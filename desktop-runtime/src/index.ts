import { createWorkerServer } from "./workerServer";

const token = process.env.SKILLTRADE_WORKER_TOKEN;
const model = process.env.SKILLTRADE_OLLAMA_MODEL;

if (!token || !model) {
  throw new Error("Set SKILLTRADE_WORKER_TOKEN and SKILLTRADE_OLLAMA_MODEL before starting the local worker.");
}

const server = createWorkerServer({ token, model });
server.listen(9000, "127.0.0.1", () => {
  process.stdout.write("SkillTrade PC worker listening on 127.0.0.1:9000\n");
});

function shutdown(): void {
  server.close(error => {
    if (error) {
      process.stderr.write("SkillTrade PC worker shutdown failed.\n");
      process.exitCode = 1;
    }
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
