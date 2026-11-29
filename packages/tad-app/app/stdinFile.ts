/**
 * Data piped to Tad (`some-command | tad`, or `tad -`), saved to a file that
 * Tad then opens like any other (#85). The file has no extension, so its
 * format comes from its contents (CSV, TSV, JSON or Parquet).
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

const isOption = (arg: string) => arg.startsWith("-") && arg !== "-";

/**
 * Whether to read stdin: when asked with `-`, or when stdin is a pipe or a
 * file, stdout is a terminal (so Tad was started from a shell, not a desktop
 * launcher or a test runner) and no file is named.
 */
export function wantsStdin(args: string[]): boolean {
  if (args.includes("-")) {
    return true;
  }
  if (process.env.TAD_TEST_HOOKS === "1" || !process.stdout.isTTY) {
    return false;
  }
  const named = args.filter((a) => !isOption(a) && a !== ".");
  if (named.length > 0) {
    return false;
  }
  try {
    const st = fs.fstatSync(0);
    return st.isFIFO() || st.isFile();
  } catch (err) {
    return false;
  }
}

const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Copy stdin to a new file, until it ends; returns the file's path. */
export function saveStdin(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tad-"));
  const target = path.join(dir, "stdin");
  const out = fs.openSync(target, "w");
  const buf = Buffer.alloc(1 << 20);
  try {
    for (;;) {
      let n: number;
      try {
        n = fs.readSync(0, buf, 0, buf.length, null);
      } catch (err: any) {
        if (err.code === "EAGAIN") {
          sleepSync(10); // a non-blocking pipe with nothing in it yet
          continue;
        }
        if (err.code === "EOF") {
          break;
        }
        throw err;
      }
      if (n === 0) {
        break;
      }
      fs.writeSync(out, buf, 0, n);
    }
  } finally {
    fs.closeSync(out);
  }
  return target;
}

/** The arguments with the saved file in place of `-`, or added at the end. */
export function withStdinFile(args: string[], file: string): string[] {
  return args.includes("-") ? args.map((a) => (a === "-" ? file : a)) : [...args, file];
}
