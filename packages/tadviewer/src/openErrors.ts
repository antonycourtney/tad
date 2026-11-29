/**
 * Why a table didn't open, in a few lines (#265): the first paragraph of
 * DuckDB's error, without Electron's wrapping, or the reader's options and
 * suggestions that follow it (they name SQL parameters).
 */
export const openErrorText = (err: unknown): string => {
  let msg = String((err as any)?.message ?? err ?? "").trim();
  msg = msg.replace(/^Error invoking remote method '[^']*': /, "");
  msg = msg.replace(/^(Error: )+/, "");
  msg = msg.split(/\n\s*\n/)[0];
  msg = msg.split(/\n\s*(?:Parser options:|Possible Solution:|file\s*=)/)[0].trim();
  if (msg === "") {
    return "Tad couldn't read it.";
  }
  return msg.length > 600 ? msg.slice(0, 600) + "…" : msg;
};

/** A table or file's name, for a title: the last part of its path. */
export const openTitle = (id: string): string => `Couldn't open ${id.split(/[\\/]/).pop() || id}`;
