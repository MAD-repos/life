// The install page's server folder: the server and the local files it imports, copied out of the checkout by
// `install-phone-ota.ts` and run there under launchd, so everything it needs must travel with it.

import { join } from "node:path";

const RELATIVE_IMPORT = /^\.\/(?<name>[\w.-]+?)(?:\.ts)?$/u;

/**
 * The install page's server and every local file it imports, by name, read from `dir` and followed through their real
 * imports: no list to forget a new file in. Anything but `node:` and `./` imports would not resolve in its folder.
 */
export const readOtaServerCode = async (
  dir: string,
  name = "ota-server.ts",
  code: Map<string, string> = new Map()
): Promise<Map<string, string>> => {
  if (code.has(name)) {
    return code;
  }
  const text = await Bun.file(join(dir, name)).text();
  code.set(name, text);
  const imports = new Bun.Transpiler({ loader: "ts" }).scanImports(text);
  const locals = imports.map(({ path }): string => {
    const local = RELATIVE_IMPORT.exec(path)?.groups?.name;
    if (local === undefined && !path.startsWith("node:")) {
      throw new Error(
        `${name} imports ${path}, which the install page's folder cannot resolve`
      );
    }
    return local === undefined ? "" : `${local}.ts`;
  });
  await Promise.all(
    locals.filter(Boolean).map((local) => readOtaServerCode(dir, local, code))
  );
  return code;
};

/** The server runs as `serve.ts`; the files it imports keep their names. */
export const servedNameOf = (name: string): string =>
  name === "ota-server.ts" ? "serve.ts" : name;

/** A folder whose server does not build is never installed (a missing import, a missing export). */
export const checkOtaServerFolder = async (dir: string): Promise<void> => {
  const built = await Bun.build({
    entrypoints: [join(dir, "serve.ts")],
    target: "bun",
    throw: false,
  });
  if (!built.success) {
    throw new Error(
      `the install page's server does not build: ${built.logs.map(String).join("; ")}`
    );
  }
};
