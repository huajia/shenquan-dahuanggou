import path from "node:path";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const variable = (name) =>
  "QA_" + name.toUpperCase().replaceAll("-", "_") + "_MODULE";
export function qaDependency(name) {
  try {
    return require(process.env[variable(name)] || name);
  } catch (error) {
    throw Error(
      "Missing QA dependency " +
        name +
        "; run npm ci, or set " +
        variable(name),
      { cause: error },
    );
  }
}
export function qaDependencyPath(name, file) {
  let directory = path.dirname(
    require.resolve(process.env[variable(name)] || name),
  );
  while (
    !fs.existsSync(path.join(directory, "package.json")) &&
    path.dirname(directory) !== directory
  )
    directory = path.dirname(directory);
  if (
    JSON.parse(fs.readFileSync(path.join(directory, "package.json"), "utf8"))
      .name !== name
  )
    throw Error("Cannot locate package root: " + name);
  const result = path.resolve(directory, file);
  if (!result.startsWith(directory + path.sep))
    throw Error("Dependency file escapes package");
  return result;
}
export const playwright = () => qaDependency("playwright");
