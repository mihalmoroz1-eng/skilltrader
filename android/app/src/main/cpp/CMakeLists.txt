cmake_minimum_required(VERSION 3.22.1)

project(skilltrade_llama_jni LANGUAGES C CXX)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(NOT ANDROID)
    message(FATAL_ERROR "SkillTrade llama.cpp JNI must be built with the Android NDK.")
endif()

if(NOT ANDROID_ABI STREQUAL "arm64-v8a" AND NOT ANDROID_ABI STREQUAL "x86_64")
    message(FATAL_ERROR "Unsupported Android ABI: ${ANDROID_ABI}")
endif()

set(LLAMA_CPP_SOURCE_DIR
    "${CMAKE_CURRENT_LIST_DIR}/../../../../third_party/llama.cpp"
    CACHE PATH "Pinned llama.cpp source directory")

if(NOT EXISTS "${LLAMA_CPP_SOURCE_DIR}/CMakeLists.txt")
    message(FATAL_ERROR
        "Pinned llama.cpp source is missing. Initialize submodules recursively before enabling SKILLTRADE_ENABLE_LLAMA_CPP.")
endif()

set(LLAMA_BUILD_COMMON OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TOOLS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_SERVER OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_APP OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_UI OFF CACHE BOOL "" FORCE)
set(LLAMA_USE_PREBUILT_UI OFF CACHE BOOL "" FORCE)
set(LLAMA_CONNECT OFF CACHE BOOL "" FORCE)
set(LLAMA_OPENSSL OFF CACHE BOOL "" FORCE)
set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
set(GGML_OPENMP OFF CACHE BOOL "" FORCE)
set(GGML_LLAMAFILE OFF CACHE BOOL "" FORCE)

add_subdirectory("${LLAMA_CPP_SOURCE_DIR}" "${CMAKE_CURRENT_BINARY_DIR}/llama.cpp")

add_library(skilltrade_llama_jni SHARED llama_jni.cpp)
set_target_properties(skilltrade_llama_jni PROPERTIES
    CXX_STANDARD 20
    CXX_STANDARD_REQUIRED ON
    CXX_EXTENSIONS OFF
)

target_include_directories(skilltrade_llama_jni PRIVATE
    "${LLAMA_CPP_SOURCE_DIR}/include"
)

target_compile_options(skilltrade_llama_jni PRIVATE
    -fexceptions
    -Wall
    -Wextra
    -Wpedantic
)

target_link_libraries(skilltrade_llama_jni
    PRIVATE
    llama
    log
)
