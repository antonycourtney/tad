/** A pretend S3 server on this computer, which says what credentials it was sent. */
import * as http from "http";
import { AddressInfo } from "net";

export interface MockS3 {
  endpoint: string;
  /** The access key and session token of each request, since the last call. */
  seen(): { key?: string; token?: string }[];
  /** Answer every request with this status, or with the file again. */
  failWith(status: number | null): void;
  close(): void;
}

export const mockS3 = async (body: string | Buffer = "a,b\n1,2\n"): Promise<MockS3> => {
  let requests: { key?: string; token?: string }[] = [];
  let status: number | null = null;
  const data = Buffer.from(body as any);
  const server = http.createServer((req, res) => {
    requests.push({
      key: /Credential=([^/]+)/.exec(req.headers.authorization ?? "")?.[1],
      token: req.headers["x-amz-security-token"] as string | undefined,
    });
    if (status !== null) {
      res.writeHead(status).end();
      return;
    }
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
    const from = range ? Number(range[1]) : 0;
    const to = range && range[2] !== "" ? Math.min(Number(range[2]), data.length - 1) : data.length - 1;
    res.writeHead(range ? 206 : 200, {
      "content-length": to - from + 1,
      "accept-ranges": "bytes",
      ...(range ? { "content-range": `bytes ${from}-${to}/${data.length}` } : {}),
      etag: '"x"',
      "last-modified": "Wed, 01 Jan 2025 00:00:00 GMT",
    });
    res.end(req.method === "HEAD" ? undefined : data.subarray(from, to + 1));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    seen: () => {
      const r = requests;
      requests = [];
      return r;
    },
    failWith: (s) => (status = s),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
};
