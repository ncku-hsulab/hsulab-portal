import { describe, tokenize, type InputToken } from "./input";
import { Nano } from "./nano";

/**
 * DEV ONLY. A tiny shell for exercising the terminal page: line editing, history, Tab
 * completion, Ctrl-C/D/L/A/E/U/K/W, bracketed paste, and a few commands (`help` lists them).
 * It connects to nothing; the banner says so.
 */

const ESC = "\x1b";
const dim = (text: string) => `${ESC}[2m${text}${ESC}[0m`;
const bold = (text: string) => `${ESC}[1m${text}${ESC}[0m`;

const files: Record<string, string> = {
  "README.md": "# gpu 使用說明\n\n1. 用 nvidia-smi 看 GPU。\n2. 長時間工作請用 tmux。\n",
  "notes.txt": "實驗紀錄\n2026-12-08  batch 64, lr 3e-4\n",
  "train.py": 'import torch\n\nprint("cuda:", torch.cuda.is_available())\n',
};
const directories = ["data/", "runs/"];

const commands: Record<string, string> = {
  help: "列出指令",
  ls: "列出檔案",
  cat: "顯示檔案",
  nano: "全螢幕編輯器（模擬）",
  keys: "顯示每個按鍵送出的位元組",
  colors: "ANSI 色彩",
  unicode: "中文與 emoji 寬度",
  seq: "印出 N 行（捲動測試）",
  url: "印出網址（連結測試）",
  echo: "印出文字",
  clear: "清除畫面",
  whoami: "目前帳號",
  hostname: "機器名稱",
  date: "現在時間",
  uname: "系統資訊",
  slow: "模擬高延遲",
  fast: "恢復正常延遲",
  drop: "模擬網路中斷",
  exit: "結束工作階段",
};

export type ShellEvents = {
  output: (text: string) => void;
  exit: (reason: "closed" | "network") => void;
  latency: (milliseconds: number) => void;
};

export class FakeShell {
  private line = "";
  private cursor = 0;
  private history: string[] = [];
  private historyIndex = 0;
  private mode: "shell" | "keys" = "shell";
  private nano: Nano | null = null;

  constructor(
    private readonly user: string,
    private readonly host: string,
    private size: { cols: number; rows: number },
    private readonly events: ShellEvents,
  ) {}

  start() {
    this.print(
      `${dim(`這是開發用的模擬終端機，沒有連到 ${this.host}。輸入 help 查看指令。`)}\r\n\r\n`,
    );
    this.prompt();
  }

  resize(size: { cols: number; rows: number }) {
    this.size = size;
    this.nano?.resize(size);
  }

  write(input: string) {
    for (const token of tokenize(input)) {
      if (this.nano) this.nano.input(token);
      else if (this.mode === "keys") this.keys(token);
      else this.key(token);
    }
  }

  private print(text: string) {
    this.events.output(text);
  }

  private get promptText() {
    return `${ESC}[32m${this.user}@${this.host}${ESC}[0m:${ESC}[34m~${ESC}[0m$ `;
  }

  private prompt() {
    // Bracketed paste on, as bash and zsh do at their prompt.
    this.print(`${ESC}[?2004h${this.promptText}`);
    this.line = "";
    this.cursor = 0;
    this.historyIndex = this.history.length;
  }

  private redraw() {
    const back = this.line.length - this.cursor;
    this.print(`\r${ESC}[K${this.promptText}${this.line}${back ? `${ESC}[${back}D` : ""}`);
  }

  private insert(text: string) {
    this.line = this.line.slice(0, this.cursor) + text + this.line.slice(this.cursor);
    this.cursor += text.length;
    this.redraw();
  }

  private key(token: InputToken) {
    if (token.kind === "text") return this.insert(token.value);
    if (token.kind === "paste") {
      const lines = token.value.replace(/\r\n?/g, "\n").split("\n");
      lines.forEach((part, index) => {
        this.insert(part);
        if (index < lines.length - 1) this.enter();
      });
      return;
    }
    if (token.kind === "sequence") return this.sequence(token.value);
    switch (token.value) {
      case "\r":
        return this.enter();
      case "\x7f":
      case "\b":
        if (this.cursor > 0) {
          this.line = this.line.slice(0, this.cursor - 1) + this.line.slice(this.cursor);
          this.cursor -= 1;
          this.redraw();
        }
        return;
      case "\t":
        return this.complete();
      case "\x03": // ^C
        this.print("^C\r\n");
        return this.prompt();
      case "\x04": // ^D
        if (!this.line) return this.quit("closed");
        return;
      case "\x0c": // ^L
        this.print(`${ESC}[H${ESC}[2J`);
        return this.redraw();
      case "\x01": // ^A
        this.cursor = 0;
        return this.redraw();
      case "\x05": // ^E
        this.cursor = this.line.length;
        return this.redraw();
      case "\x15": // ^U
        this.line = this.line.slice(this.cursor);
        this.cursor = 0;
        return this.redraw();
      case "\x0b": // ^K
        this.line = this.line.slice(0, this.cursor);
        return this.redraw();
      case "\x17": {
        // ^W
        const before = this.line.slice(0, this.cursor).replace(/\S+\s*$/, "");
        this.line = before + this.line.slice(this.cursor);
        this.cursor = before.length;
        return this.redraw();
      }
      case "\x12": // ^R
        this.print(`\r\n${dim("（模擬：反向搜尋由真正的 shell 提供）")}\r\n`);
        return this.redraw();
      default:
        this.print("\x07");
    }
  }

  private sequence(value: string) {
    const final = value.at(-1);
    // oxlint-disable-next-line no-control-regex
    if (!/^\x1b(\[|O)(1;\d)?[ABCDHF]$/.test(value)) return;
    if (final === "A" || final === "B") {
      const next = this.historyIndex + (final === "A" ? -1 : 1);
      if (next < 0 || next > this.history.length) return;
      this.historyIndex = next;
      this.line = this.history[next] ?? "";
      this.cursor = this.line.length;
    }
    if (final === "C") this.cursor = Math.min(this.line.length, this.cursor + 1);
    if (final === "D") this.cursor = Math.max(0, this.cursor - 1);
    if (final === "H") this.cursor = 0;
    if (final === "F") this.cursor = this.line.length;
    this.redraw();
  }

  private complete() {
    const before = this.line.slice(0, this.cursor);
    const words = before.split(/\s+/);
    const word = words.at(-1) ?? "";
    const pool =
      words.length === 1 ? Object.keys(commands) : [...Object.keys(files), ...directories];
    const matches = pool.filter((item) => item.startsWith(word));
    if (matches.length === 1) {
      const rest = matches[0]!.slice(word.length);
      return this.insert(rest.endsWith("/") ? rest : `${rest} `);
    }
    if (matches.length > 1) {
      this.print(`\r\n${matches.join("  ")}\r\n`);
      return this.redraw();
    }
    this.print("\x07");
  }

  private enter() {
    this.print(`${ESC}[?2004l\r\n`);
    const input = this.line.trim();
    if (input && this.history.at(-1) !== input) this.history.push(input);
    if (input) this.run(input);
    if (!this.nano && this.mode === "shell") this.prompt();
  }

  private run(input: string) {
    const [name = "", ...args] = input.split(/\s+/);
    const out = (text = "") => this.print(`${text}\r\n`);
    switch (name) {
      case "help":
        for (const [command, about] of Object.entries(commands))
          out(`  ${bold(command.padEnd(9))}${about}`);
        return;
      case "ls":
        return out(
          [...directories.map((dir) => `${ESC}[34m${dir}${ESC}[0m`), ...Object.keys(files)].join(
            "  ",
          ),
        );
      case "cat": {
        const file = files[args[0] ?? ""];
        return file === undefined
          ? out(`cat: ${args[0] ?? ""}: 沒有這個檔案`)
          : this.print(file.replace(/\n/g, "\r\n"));
      }
      case "nano":
        this.nano = new Nano(
          args[0] ?? "新檔案",
          files[args[0] ?? ""] ?? "",
          this.size,
          (text) => this.print(text),
          () => {
            this.nano = null;
            this.prompt();
          },
        );
        return;
      case "keys":
        this.mode = "keys";
        return out(dim("按任意鍵顯示它送出的位元組。Ctrl-C 結束。"));
      case "colors": {
        let row = "";
        for (let code = 0; code < 16; code++)
          row += `${ESC}[48;5;${code}m  ${code.toString().padStart(2)}  ${ESC}[0m`;
        out(row.slice(0, row.length / 2));
        out(row.slice(row.length / 2));
        return out(
          `${bold("粗體")} ${ESC}[3m斜體${ESC}[0m ${ESC}[4m底線${ESC}[0m ${dim("淡色")} ${ESC}[7m反白${ESC}[0m`,
        );
      }
      case "unicode":
        out("中文寬度：｜一二三四五｜");
        out("emoji：👍 🚀 🧪 ｜");
        return out("box：┌─┬─┐ │ │ │ └─┴─┘");
      case "seq": {
        const count = Math.min(5000, Math.max(1, Number(args[0]) || 100));
        for (let index = 1; index <= count; index++) out(String(index));
        return;
      }
      case "url":
        return out("文件：https://portal.hsulab.net/help/connect");
      case "echo":
        return out(args.join(" "));
      case "clear":
        return this.print(`${ESC}[H${ESC}[2J`);
      case "whoami":
        return out(this.user);
      case "hostname":
        return out(this.host);
      case "date":
        return out(new Date().toString());
      case "uname":
        return out(`Linux ${this.host} 6.8.0-hsulab x86_64 GNU/Linux`);
      case "slow":
        this.events.latency(420);
        return out(dim("延遲 420 ms"));
      case "fast":
        this.events.latency(24);
        return out(dim("延遲恢復"));
      case "drop":
        return this.quit("network");
      case "exit":
        out("logout");
        return this.quit("closed");
      default:
        return out(`${name}: command not found`);
    }
  }

  private keys(token: InputToken) {
    if (token.kind === "control" && token.value === "\x03") {
      this.mode = "shell";
      this.print("^C\r\n");
      return this.prompt();
    }
    this.print(`${describe(token)}\r\n`);
  }

  private quit(reason: "closed" | "network") {
    this.line = "";
    this.events.exit(reason);
  }
}
