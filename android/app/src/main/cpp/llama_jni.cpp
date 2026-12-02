#include <jni.h>

#include "llama.h"

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <exception>
#include <mutex>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

constexpr uint32_t kMinContextTokens = 512;
constexpr uint32_t kMaxContextTokens = 4096;
constexpr int32_t kMaxPromptBytes = 64 * 1024;
constexpr int32_t kMaxCompletionTokens = 256;

struct EngineState {
    std::mutex mutex;
    std::atomic<bool> cancelRequested{false};
    llama_model *model = nullptr;
    llama_context *context = nullptr;
    uint32_t contextTokens = 0;
};

EngineState g_engine;
std::once_flag g_backendInit;

bool javaStringToUtf8(JNIEnv *env, jstring value, std::string &result) {
    if (value == nullptr) {
        return false;
    }

    const jsize length = env->GetStringLength(value);
    if (length < 0 || length > kMaxPromptBytes) {
        return false;
    }

    const jchar *characters = env->GetStringChars(value, nullptr);
    if (characters == nullptr) {
        return false;
    }

    result.clear();
    result.reserve(static_cast<size_t>(length) * 3);

    for (jsize index = 0; index < length; ++index) {
        uint32_t codePoint = characters[index];
        if (codePoint >= 0xD800 && codePoint <= 0xDBFF) {
            if (index + 1 < length) {
                const uint32_t low = characters[index + 1];
                if (low >= 0xDC00 && low <= 0xDFFF) {
                    codePoint = 0x10000 + ((codePoint - 0xD800) << 10) + (low - 0xDC00);
                    ++index;
                } else {
                    codePoint = 0xFFFD;
                }
            } else {
                codePoint = 0xFFFD;
            }
        } else if (codePoint >= 0xDC00 && codePoint <= 0xDFFF) {
            codePoint = 0xFFFD;
        }

        if (codePoint <= 0x7F) {
            result.push_back(static_cast<char>(codePoint));
        } else if (codePoint <= 0x7FF) {
            result.push_back(static_cast<char>(0xC0 | (codePoint >> 6)));
            result.push_back(static_cast<char>(0x80 | (codePoint & 0x3F)));
        } else if (codePoint <= 0xFFFF) {
            result.push_back(static_cast<char>(0xE0 | (codePoint >> 12)));
            result.push_back(static_cast<char>(0x80 | ((codePoint >> 6) & 0x3F)));
            result.push_back(static_cast<char>(0x80 | (codePoint & 0x3F)));
        } else {
            result.push_back(static_cast<char>(0xF0 | (codePoint >> 18)));
            result.push_back(static_cast<char>(0x80 | ((codePoint >> 12) & 0x3F)));
            result.push_back(static_cast<char>(0x80 | ((codePoint >> 6) & 0x3F)));
            result.push_back(static_cast<char>(0x80 | (codePoint & 0x3F)));
        }
    }

    env->ReleaseStringChars(value, characters);
    return result.size() <= static_cast<size_t>(kMaxPromptBytes);
}

void throwJava(JNIEnv *env, const char *className, const std::string &message) {
    jclass exceptionClass = env->FindClass(className);
    if (exceptionClass != nullptr) {
        env->ThrowNew(exceptionClass, message.c_str());
        env->DeleteLocalRef(exceptionClass);
    }
}

bool abortDecode(void *data) {
    const auto *cancelFlag = static_cast<const std::atomic<bool> *>(data);
    return cancelFlag != nullptr && cancelFlag->load(std::memory_order_relaxed);
}

void releaseModelLocked() {
    if (g_engine.context != nullptr) {
        llama_free(g_engine.context);
        g_engine.context = nullptr;
    }
    if (g_engine.model != nullptr) {
        llama_model_free(g_engine.model);
        g_engine.model = nullptr;
    }
    g_engine.contextTokens = 0;
    g_engine.cancelRequested.store(false, std::memory_order_relaxed);
}

bool addBatchToken(
    llama_batch_ext *batch,
    llama_token token,
    llama_pos position,
    std::string &error
) {
    llama_batch_ext_clear(batch);
    const int32_t index = llama_batch_ext_add_token(batch, 0, token);
    if (index < 0) {
        error = "llama_batch_ext_add_token_failed";
        return false;
    }
    if (!llama_batch_ext_set_pos(batch, index, &position)) {
        error = "llama_batch_ext_set_pos_failed";
        return false;
    }
    if (!llama_batch_ext_set_output_logits(batch, index, true)) {
        error = "llama_batch_ext_set_output_logits_failed";
        return false;
    }
    return true;
}

jstring toJavaString(JNIEnv *env, const std::string &utf8) {
    std::vector<jchar> utf16;
    utf16.reserve(utf8.size());

    for (size_t index = 0; index < utf8.size();) {
        const auto first = static_cast<uint8_t>(utf8[index]);
        uint32_t codePoint = 0;
        size_t width = 0;

        if (first <= 0x7F) {
            codePoint = first;
            width = 1;
        } else if (first >= 0xC2 && first <= 0xDF && index + 1 < utf8.size()) {
            const auto second = static_cast<uint8_t>(utf8[index + 1]);
            if ((second & 0xC0) == 0x80) {
                codePoint = ((first & 0x1F) << 6) | (second & 0x3F);
                width = 2;
            }
        } else if (first >= 0xE0 && first <= 0xEF && index + 2 < utf8.size()) {
            const auto second = static_cast<uint8_t>(utf8[index + 1]);
            const auto third = static_cast<uint8_t>(utf8[index + 2]);
            if ((second & 0xC0) == 0x80 && (third & 0xC0) == 0x80 &&
                !(first == 0xE0 && second < 0xA0) &&
                !(first == 0xED && second >= 0xA0)) {
                codePoint = ((first & 0x0F) << 12) |
                            ((second & 0x3F) << 6) |
                            (third & 0x3F);
                width = 3;
            }
        } else if (first >= 0xF0 && first <= 0xF4 && index + 3 < utf8.size()) {
            const auto second = static_cast<uint8_t>(utf8[index + 1]);
            const auto third = static_cast<uint8_t>(utf8[index + 2]);
            const auto fourth = static_cast<uint8_t>(utf8[index + 3]);
            if ((second & 0xC0) == 0x80 && (third & 0xC0) == 0x80 &&
                (fourth & 0xC0) == 0x80 &&
                !(first == 0xF0 && second < 0x90) &&
                !(first == 0xF4 && second >= 0x90)) {
                codePoint = ((first & 0x07) << 18) |
                            ((second & 0x3F) << 12) |
                            ((third & 0x3F) << 6) |
                            (fourth & 0x3F);
                width = 4;
            }
        }

        if (width == 0) {
            utf16.push_back(static_cast<jchar>(0xFFFD));
            ++index;
            continue;
        }

        index += width;
        if (codePoint <= 0xFFFF) {
            utf16.push_back(static_cast<jchar>(codePoint));
        } else {
            codePoint -= 0x10000;
            utf16.push_back(static_cast<jchar>(0xD800 + (codePoint >> 10)));
            utf16.push_back(static_cast<jchar>(0xDC00 + (codePoint & 0x3FF)));
        }
    }

    return env->NewString(
        utf16.empty() ? nullptr : utf16.data(),
        static_cast<jsize>(utf16.size())
    );
}

bool tokenToUtf8(
    const llama_vocab *vocab,
    llama_token token,
    std::string &piece,
    std::string &error
) {
    std::vector<char> buffer(256);
    int32_t length = llama_token_to_piece(
        vocab, token, buffer.data(), static_cast<int32_t>(buffer.size()), 0, true
    );

    if (length < 0) {
        const auto required = static_cast<size_t>(-length);
        if (required > 64 * 1024) {
            error = "token_piece_too_large";
            return false;
        }
        buffer.resize(required);
        length = llama_token_to_piece(
            vocab, token, buffer.data(), static_cast<int32_t>(buffer.size()), 0, true
        );
    }

    if (length < 0 || static_cast<size_t>(length) > buffer.size()) {
        error = "token_to_piece_failed";
        return false;
    }

    piece.assign(buffer.data(), static_cast<size_t>(length));
    return true;
}

} // namespace

extern "C" JNIEXPORT jboolean JNICALL
Java_com_skilltrader_demo_ai_NativeLlamaRuntime_nativeLoadModel(
    JNIEnv *env,
    jobject,
    jstring modelPath,
    jint contextTokens,
    jint threadCount
) {
    if (modelPath == nullptr) {
        throwJava(env, "java/lang/IllegalArgumentException", "Model path is required.");
        return JNI_FALSE;
    }
    if (contextTokens < static_cast<jint>(kMinContextTokens) ||
        contextTokens > static_cast<jint>(kMaxContextTokens)) {
        throwJava(env, "java/lang/IllegalArgumentException", "Context size is outside the supported range.");
        return JNI_FALSE;
    }
    if (threadCount < 1 || threadCount > 8) {
        throwJava(env, "java/lang/IllegalArgumentException", "Thread count must be between 1 and 8.");
        return JNI_FALSE;
    }

    std::string path;
    if (!javaStringToUtf8(env, modelPath, path) || path.empty()) {
        throwJava(env, "java/lang/IllegalArgumentException", "Model path is invalid.");
        return JNI_FALSE;
    }

    if (path.empty()) {
        throwJava(env, "java/lang/IllegalArgumentException", "Model path is empty.");
        return JNI_FALSE;
    }

    std::lock_guard<std::mutex> lock(g_engine.mutex);
    releaseModelLocked();

    try {
        std::call_once(g_backendInit, [] { llama_backend_init(); });

        llama_model_params modelParams = llama_model_default_params();
        modelParams.n_gpu_layers = 0;
        g_engine.model = llama_model_load_from_file(path.c_str(), modelParams);
        if (g_engine.model == nullptr) {
            throw std::runtime_error("llama_model_load_failed");
        }

        llama_context_params contextParams = llama_context_default_params();
        contextParams.n_ctx = static_cast<uint32_t>(contextTokens);
        contextParams.n_batch = static_cast<uint32_t>(contextTokens);
        contextParams.n_threads = threadCount;
        contextParams.n_threads_batch = threadCount;
        contextParams.abort_callback = abortDecode;
        contextParams.abort_callback_data = &g_engine.cancelRequested;

        g_engine.context = llama_init_from_model(g_engine.model, contextParams);
        if (g_engine.context == nullptr) {
            releaseModelLocked();
            throw std::runtime_error("llama_context_initialization_failed");
        }

        g_engine.contextTokens = static_cast<uint32_t>(contextTokens);
        return JNI_TRUE;
    } catch (const std::exception &exception) {
        releaseModelLocked();
        throwJava(env, "java/lang/IllegalStateException", exception.what());
        return JNI_FALSE;
    } catch (...) {
        releaseModelLocked();
        throwJava(env, "java/lang/IllegalStateException", "Unknown native model initialization error.");
        return JNI_FALSE;
    }
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_skilltrader_demo_ai_NativeLlamaRuntime_nativeGenerate(
    JNIEnv *env,
    jobject,
    jstring prompt,
    jint maxTokens
) {
    if (prompt == nullptr) {
        throwJava(env, "java/lang/IllegalArgumentException", "Prompt is required.");
        return nullptr;
    }
    if (maxTokens < 1 || maxTokens > kMaxCompletionTokens) {
        throwJava(env, "java/lang/IllegalArgumentException", "Completion token limit is outside the supported range.");
        return nullptr;
    }

    std::string promptText;
    if (!javaStringToUtf8(env, prompt, promptText) || promptText.empty()) {
        throwJava(env, "java/lang/IllegalArgumentException", "Prompt must contain between 1 byte and 64 KiB of UTF-8 text.");
        return nullptr;
    }

    std::lock_guard<std::mutex> lock(g_engine.mutex);
    if (g_engine.model == nullptr || g_engine.context == nullptr) {
        throwJava(env, "java/lang/IllegalStateException", "No local model is loaded.");
        return nullptr;
    }

    g_engine.cancelRequested.store(false, std::memory_order_relaxed);
    const llama_vocab *vocab = llama_model_get_vocab(g_engine.model);
    const int32_t requiredTokens = llama_tokenize(
        vocab,
        promptText.c_str(),
        static_cast<int32_t>(promptText.size()),
        nullptr,
        0,
        true,
        false
    );

    if (requiredTokens == INT32_MIN || requiredTokens >= 0) {
        throwJava(env, "java/lang/IllegalArgumentException", "Prompt tokenization failed.");
        return nullptr;
    }

    const int32_t promptTokenCount = -requiredTokens;
    if (promptTokenCount <= 0 ||
        static_cast<uint64_t>(promptTokenCount) + static_cast<uint64_t>(maxTokens) > g_engine.contextTokens) {
        throwJava(env, "java/lang/IllegalArgumentException", "Prompt and completion exceed the configured context window.");
        return nullptr;
    }

    std::vector<llama_token> promptTokens(static_cast<size_t>(promptTokenCount));
    const int32_t tokenized = llama_tokenize(
        vocab,
        promptText.c_str(),
        static_cast<int32_t>(promptText.size()),
        promptTokens.data(),
        promptTokenCount,
        true,
        false
    );
    if (tokenized < 0 || tokenized != promptTokenCount) {
        throwJava(env, "java/lang/IllegalArgumentException", "Prompt tokenization returned an invalid token count.");
        return nullptr;
    }

    llama_sampler *sampler = llama_sampler_chain_init(llama_sampler_chain_default_params());
    if (sampler == nullptr) {
        throwJava(env, "java/lang/IllegalStateException", "Sampler initialization failed.");
        return nullptr;
    }
    llama_sampler_chain_add(sampler, llama_sampler_init_greedy());

    llama_batch_ext *batch = llama_batch_ext_init(g_engine.context);
    if (batch == nullptr) {
        llama_sampler_free(sampler);
        throwJava(env, "java/lang/IllegalStateException", "Batch initialization failed.");
        return nullptr;
    }

    std::string output;
    std::string error;
    bool failed = false;

    for (int32_t index = 0; index < promptTokenCount; ++index) {
        const int32_t batchIndex = llama_batch_ext_add_token(batch, 0, promptTokens[static_cast<size_t>(index)]);
        const llama_pos position = index;
        if (batchIndex < 0 || !llama_batch_ext_set_pos(batch, batchIndex, &position)) {
            error = "prompt_batch_setup_failed";
            failed = true;
            break;
        }
        if (index == promptTokenCount - 1 &&
            !llama_batch_ext_set_output_logits(batch, batchIndex, true)) {
            error = "prompt_logits_setup_failed";
            failed = true;
            break;
        }
    }

    if (!failed && llama_process(g_engine.context, LLAMA_PROCESS_TYPE_DECODE, batch) != 0) {
        if (!g_engine.cancelRequested.load(std::memory_order_relaxed)) {
            error = "prompt_decode_failed";
            failed = true;
        }
    }

    llama_pos nextPosition = promptTokenCount;
    for (jint generated = 0; !failed && generated < maxTokens; ++generated) {
        if (g_engine.cancelRequested.load(std::memory_order_relaxed)) {
            break;
        }

        const llama_token nextToken = llama_sampler_sample(sampler, g_engine.context, -1);
        if (llama_vocab_is_eog(vocab, nextToken)) {
            break;
        }

        std::string piece;
        if (!tokenToUtf8(vocab, nextToken, piece, error)) {
            failed = true;
            break;
        }
        output += piece;

        if (generated + 1 >= maxTokens) {
            break;
        }
        if (!addBatchToken(batch, nextToken, nextPosition, error)) {
            failed = true;
            break;
        }
        ++nextPosition;

        const int32_t decodeStatus = llama_process(
            g_engine.context, LLAMA_PROCESS_TYPE_DECODE, batch
        );
        if (decodeStatus != 0) {
            if (!g_engine.cancelRequested.load(std::memory_order_relaxed)) {
                error = "token_decode_failed";
                failed = true;
            }
            break;
        }
    }

    llama_batch_ext_free(batch);
    llama_sampler_free(sampler);

    if (failed) {
        throwJava(env, "java/lang/IllegalStateException", error);
        return nullptr;
    }
    return toJavaString(env, output);
}

extern "C" JNIEXPORT void JNICALL
Java_com_skilltrader_demo_ai_NativeLlamaRuntime_nativeCancel(
    JNIEnv *,
    jobject
) {
    g_engine.cancelRequested.store(true, std::memory_order_relaxed);
}

extern "C" JNIEXPORT void JNICALL
Java_com_skilltrader_demo_ai_NativeLlamaRuntime_nativeUnloadModel(
    JNIEnv *,
    jobject
) {
    std::lock_guard<std::mutex> lock(g_engine.mutex);
    releaseModelLocked();
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_skilltrader_demo_ai_NativeLlamaRuntime_nativeVersionInternal(
    JNIEnv *env,
    jobject
) {
    std::call_once(g_backendInit, [] { llama_backend_init(); });
    const char *version = llama_version();
    return env->NewStringUTF(version != nullptr ? version : "unknown");
}
