const crypto = require("crypto");

exports.hash = (password) => crypto.createHash("md5").update(password).digest("hex");
