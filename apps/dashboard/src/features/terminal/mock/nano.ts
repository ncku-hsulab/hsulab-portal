import type { InputToken } from "./input";

/**
 * DEV ONLY. A nano-like full-screen editor on the alternate screen, for checking the key bar
 * (arrows, ^O, ^X, ^K), resizing and redraws. Not a real editor: enough to move and type.
 */

const ESC = "\x1b";
const inverse = (text: string) => `${ESC}[7m${text}${ESC}[0m`;

export class Nano {
  private lines: string[];
  private row = 0;
  private column = 0;
  private top = 0;
  private status = "";
  private cut: string | null = null;
  private closed = false;

  constructor(
    private readonly file: string,
    content: string,
    private size: { cols: number; rows: number },
    private readonly out: (text: string) => void,
    private readonly exit: () => void,
  ) {
    this.lines = content.split("\n");
    this.out(`${ESC}[?1049h${ESC}[?1h`);
    this.draw();
  }

  resize(size: { cols: number; rows: number }) {
    this.size = size;
    if (!this.closed) this.draw();
  }

  input(token: InputToken) {
    this.status = "";
    if (token.kind === "text") this.insert(token.value);
    else if (token.kind === "paste")
      for (const character of token.value) this.insert(character === "\n" ? "\r" : character);
    else if (token.kind === "control") this.control(token.value);
    else this.sequence(token.value);
    if (!this.closed) this.draw();
  }

  private control(value: string) {
    switch (value) {
      case "\x18": // ^X
        this.closed = true;
        this.out(`${ESC}[?1l${ESC}[?1049l`);
        this.exit();
        return;
      case "\x0f": // ^O
        this.status = `[ 已寫入 ${this.lines.length} 行（模擬，沒有存檔） ]`;
        return;
      case "\x0b": // ^K
        this.cut = this.lines.splice(this.row, 1)[0] ?? "";
        if (!this.lines.length) this.lines.push("");
        this.row = Math.min(this.row, this.lines.length - 1);
        this.column = 0;
        this.status = "[ 已剪下 1 行 ]";
        return;
      case "\x15": // ^U
        if (this.cut !== null) this.lines.splice(this.row, 0, this.cut);
        return;
      case "\x07": // ^G
        this.status = "^O 寫入 · ^X 離開 · ^K 剪下 · ^U 貼回 · 方向鍵移動";
        return;
      case "\r":
        this.insert("\r");
        return;
      case "\x7f":
      case "\b":
        this.backspace();
        return;
      default:
        this.status = `[ 收到 ^${String.fromCharCode(value.charCodeAt(0) + 0x40)} ]`;
    }
  }

  private sequence(value: string) {
    const final = value.at(-1);
    const line = this.lines[this.row] ?? "";
    // oxlint-disable-next-line no-control-regex
    if (/^\x1b(\[|O)(1;\d)?[ABCDHF]$/.test(value)) {
      if (final === "A") this.row = Math.max(0, this.row - 1);
      if (final === "B") this.row = Math.min(this.lines.length - 1, this.row + 1);
      if (final === "C") this.column = Math.min(line.length, this.column + 1);
      if (final === "D") this.column = Math.max(0, this.column - 1);
      if (final === "H") this.column = 0;
      if (final === "F") this.column = line.length;
    } else if (value === `${ESC}[5~`) this.row = Math.max(0, this.row - this.view());
    else if (value === `${ESC}[6~`)
      this.row = Math.min(this.lines.length - 1, this.row + this.view());
    else this.status = `[ 收到 ${value.replace(ESC, "ESC ")} ]`;
    this.column = Math.min(this.column, (this.lines[this.row] ?? "").length);
  }

  private insert(character: string) {
    const line = this.lines[this.row] ?? "";
    if (character === "\r") {
      this.lines.splice(this.row, 1, line.slice(0, this.column), line.slice(this.column));
      this.row += 1;
      this.column = 0;
      return;
    }
    this.lines[this.row] = line.slice(0, this.column) + character + line.slice(this.column);
    this.column += character.length;
  }

  private backspace() {
    const line = this.lines[this.row] ?? "";
    if (this.column > 0) {
      this.lines[this.row] = line.slice(0, this.column - 1) + line.slice(this.column);
      this.column -= 1;
    } else if (this.row > 0) {
      const previous = this.lines[this.row - 1] ?? "";
      this.lines.splice(this.row - 1, 2, previous + line);
      this.row -= 1;
      this.column = previous.length;
    }
  }

  private view = () => Math.max(1, this.size.rows - 4);

  private draw() {
    const { cols } = this.size;
    const view = this.view();
    if (this.row < this.top) this.top = this.row;
    if (this.row >= this.top + view) this.top = this.row - view + 1;
    const pad = (text: string) => text.slice(0, cols).padEnd(cols);
    const title = `  模擬 nano   ${this.file}`;
    let screen = `${ESC}[H${ESC}[2J${inverse(pad(title))}\r\n`;
    for (let index = 0; index < view; index++) {
      const line = this.lines[this.top + index];
      screen += `${ESC}[${index + 2};1H${line === undefined ? "" : line.slice(0, cols)}`;
    }
    const footer1 = `${inverse("^G")} 說明  ${inverse("^O")} 寫入  ${inverse("^K")} 剪下  ${inverse("^U")} 貼回`;
    const footer2 = `${inverse("^X")} 離開  ${inverse("方向鍵")} 移動`;
    screen += `${ESC}[${this.size.rows - 2};1H${this.status ? inverse(this.status.slice(0, cols)) : ""}`;
    screen += `${ESC}[${this.size.rows - 1};1H${footer1}${ESC}[${this.size.rows};1H${footer2}`;
    screen += `${ESC}[${this.row - this.top + 2};${this.column + 1}H`;
    this.out(screen);
  }
}
