import { test } from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { buildZipArchive, crc32 } from "./zip-builder.ts";

test("crc32 matches standard IEEE check value for '123456789'", () => {
  assert.equal(crc32(Buffer.from("123456789", "utf8")), 0xcbf43926);
});

test("buildZipArchive produces valid PKZIP headers and round-trips content", () => {
  const content = Buffer.from("Hello HRestroSewa Print Agent!\r\n", "utf8");
  const zip = buildZipArchive([
    { name: "HRestroSewa-Print-Agent/hello.txt", content },
  ]);

  // Local file header signature PK\x03\x04
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  const compSize = zip.readUInt32LE(18);
  const nameLen = zip.readUInt16LE(26);
  const compData = zip.subarray(30 + nameLen, 30 + nameLen + compSize);
  assert.deepEqual(inflateRawSync(compData), content);
  // EOCD signature PK\x05\x06 at end
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
});
