const fs = require("fs");
const path = require("path");

const ROOT = "/srv/docs/";

function resolveInside(name) {
  const file = path.resolve(ROOT, name);
  if (!file.startsWith(ROOT)) throw new Error("outside the document folder");
  return file;
}

exports.read = (name) => fs.readFileSync(resolveInside(name));
