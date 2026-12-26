import assert from "node:assert/strict";
import test from "node:test";
import { coveringFolder, displayPath, folderName, searchFolderRows } from "../src/displayPath.ts";

test("the unified list counts shared paths once and keeps their file controls", () => {
  const roots = ["C:\\Users\\Alex\\Documents", "D:\\Apps"];
  const startMenu = "C:\\Start Menu";
  assert.deepEqual(searchFolderRows(roots, ["d:/apps/", startMenu]), [
    { path: roots[0], editable: true, applications: false },
    { path: roots[1], editable: true, applications: true },
    { path: startMenu, editable: false, applications: true },
  ]);
  assert.deepEqual(searchFolderRows(roots, []),
    roots.map(path => ({ path, editable: true, applications: false })));
});

test("clearing file folders keeps only enabled app locations", () => {
  assert.deepEqual(searchFolderRows([], ["/Applications"]), [
    { path: "/Applications", editable: false, applications: true },
  ]);
  assert.deepEqual(searchFolderRows([], []), []);
});

test("search folder labels preserve drive roots and hide Windows system prefixes", () => {
  assert.equal(folderName("/"), "/");
  assert.equal(folderName("/Users/alex/Music/"), "Music");
  assert.equal(folderName("D:\\"), "D:\\");
  assert.equal(folderName("\\\\?\\D:\\Media\\Videos"), "Videos");
  assert.equal(displayPath("\\\\?\\UNC\\server\\share\\Photos"), "\\\\server\\share\\Photos");
});

test("overlap notices match directory boundaries", () => {
  const roots = ["/Users/alex/Work", "/Users/alex/Pictures/"];
  assert.equal(coveringFolder(roots, "/Users/alex/Pictures"), roots[1]);
  assert.equal(coveringFolder(roots, "/Users/alex/Work/Reports"), roots[0]);
  assert.equal(coveringFolder(roots, "/Users/alex/Workshop"), undefined);
  assert.equal(coveringFolder(roots, "/Users/alex"), undefined);
  assert.equal(coveringFolder(["/"], "/Users/alex"), "/");
});

test("Windows paths ignore case, trailing separators and slash direction", () => {
  const music = "C:\\Users\\Alex\\Music\\";
  assert.equal(coveringFolder([music], "c:/users/alex/music"), music);
  assert.equal(coveringFolder([music], "C:\\Users\\Alex\\Musicals"), undefined);
  const unc = "\\\\server\\share";
  assert.equal(coveringFolder([unc], "\\\\?\\UNC\\Server\\Share\\Photos"), unc);
});

test("custom application folders keep independent controls on shared Windows paths", () => {
  assert.deepEqual(searchFolderRows(["D:/Apps"], [], ["d:/apps/", "E:/Tools"]), [
    { path: "D:/Apps", editable: true, applications: false, customPath: "d:/apps/" },
    { path: "E:/Tools", editable: false, applications: false, customPath: "E:/Tools" },
  ]);
});
