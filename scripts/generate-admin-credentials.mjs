#!/usr/bin/env node
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { createInterface } from "node:readline";
import { stdin, stdout } from "node:process";

const MIN_PASSWORD_LENGTH = 16;
const MAX_PASSWORD_LENGTH = 256;

function ask(question) {
  const terminal = createInterface({ input: stdin, output: stdout });
  return new Promise((resolve) => {
    terminal.question(question, (answer) => {
      terminal.close();
      resolve(answer);
    });
  });
}

function readHidden(question) {
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
      reject(new Error("Запустите генератор в обычном интерактивном терминале."));
      return;
    }

    let value = "";
    stdout.write(question);
    stdin.setEncoding("utf8");

    const cleanup = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
    };

    const onData = (chunk) => {
      for (const character of chunk) {
        if (character === "\u0003") {
          cleanup();
          stdout.write("\n");
          reject(new Error("Операция отменена."));
          return;
        }

        if (character === "\r" || character === "\n") {
          cleanup();
          stdout.write("\n");
          resolve(value);
          return;
        }

        if (character === "\u007f" || character === "\b") {
          if (value.length > 0) {
            value = value.slice(0, -1);
            stdout.write("\b \b");
          }
          continue;
        }

        // Restrict input to printable ASCII to avoid terminal-control and
        // multi-byte editing edge cases in raw mode.
        if (character >= "\x20" && character <= "\x7e") {
          value += character;
          stdout.write("*");
        }
      }
    };

    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

function validatePassword(password) {
  return (
    password.length >= MIN_PASSWORD_LENGTH &&
    password.length <= MAX_PASSWORD_LENGTH &&
    /^[\x20-\x7e]+$/.test(password)
  );
}

async function main() {
  const email = (await ask("Email администратора: ")).trim().toLowerCase();
  if (
    email.length === 0 ||
    email.length > 320 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new Error("Укажите корректный email (до 320 символов).");
  }

  const password = await readHidden("Новый пароль (ввод скрыт): ");
  if (!validatePassword(password)) {
    throw new Error(
      `Пароль должен содержать ${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} печатных ASCII-символов.`
    );
  }

  const confirmation = await readHidden("Повторите пароль: ");
  const passwordBuffer = Buffer.from(password, "utf8");
  const confirmationBuffer = Buffer.from(confirmation, "utf8");
  const matches =
    passwordBuffer.length === confirmationBuffer.length &&
    timingSafeEqual(passwordBuffer, confirmationBuffer);

  passwordBuffer.fill(0);
  confirmationBuffer.fill(0);

  if (!matches) {
    throw new Error("Пароли не совпадают. Значения не были созданы.");
  }

  const salt = randomBytes(16).toString("hex");
  const passwordHash = scryptSync(password, salt, 64).toString("hex");
  const sessionSecret = randomBytes(48).toString("base64url");

  stdout.write("\nСозданы значения для secret manager. Скопируйте их напрямую; не добавляйте в Git.\n\n");
  stdout.write(`SKILL_TRADER_ADMIN_EMAIL=${email}\n`);
  stdout.write(`SKILL_TRADER_ADMIN_PASSWORD_HASH=scrypt$${salt}$${passwordHash}\n`);
  stdout.write(`AUTH_SESSION_SECRET=${sessionSecret}\n\n`);
  stdout.write("Пароль не выводился. Сохраните значения в менеджере секретов хостинга.\n");
}

main().catch((error) => {
  stdout.write(`\nОшибка: ${error instanceof Error ? error.message : "не удалось создать значения"}\n`);
  process.exitCode = 1;
});
