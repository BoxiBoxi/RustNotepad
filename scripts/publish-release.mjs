#!/usr/bin/env node
// Hoàn tất một release trên GitHub sau khi đã tải lên bản cài của mọi nền tảng
// (Windows: scripts/release-windows.ps1, macOS: scripts/build-mac-release.sh, Linux: GitHub Actions).
//
//   node scripts/publish-release.mjs v0.1.1
//
// Script làm hai việc:
// 1. Tạo latest.json cho tự cập nhật (app đọc releases/latest/download/latest.json),
//    từ các file .sig đi kèm bản cài. Thiếu .sig của nền tảng nào thì nền tảng đó không tự cập nhật.
// 2. Tải lên thêm bản sao tên cố định (không có số phiên bản), để link
//    releases/latest/download/<tên> và oxpad.app/download/* luôn trỏ tới bản mới nhất.
//
// Cần GitHub CLI (gh) đã đăng nhập.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO = "BoxiBoxi/RustNotepad";
const tag = process.argv[2];
if (!/^v\d+\.\d+\.\d+/.test(tag ?? "")) {
  console.error("Dùng: node scripts/publish-release.mjs v0.1.1");
  process.exit(1);
}
const version = tag.slice(1);

const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const release = JSON.parse(gh("api", `repos/${REPO}/releases/tags/${tag}`));
const assets = new Map(release.assets.map((a) => [a.name, a]));
const url = (name) => `https://github.com/${REPO}/releases/download/${tag}/${encodeURIComponent(name)}`;

const tmp = mkdtempSync(join(tmpdir(), "oxpad-release-"));
const download = (names) => {
  const want = names.filter((n) => assets.has(n));
  if (want.length) gh("release", "download", tag, "--repo", REPO, "--dir", tmp, "--clobber", ...want.flatMap((n) => ["--pattern", n]));
  return want;
};

try {
  // ---------------------------------------------------------------- 1. latest.json
  // nền tảng trong latest.json -> file cập nhật (file .sig cùng tên + ".sig")
  const targets = {
    "windows-x86_64": `Oxpad_${version}_x64-setup.exe`,
    "darwin-aarch64": `Oxpad_${version}_universal.app.tar.gz`,
    "darwin-x86_64": `Oxpad_${version}_universal.app.tar.gz`,
    "linux-x86_64": `Oxpad_${version}_amd64.AppImage`,
    "linux-aarch64": `Oxpad_${version}_aarch64.AppImage`,
  };
  const sigs = download([...new Set(Object.values(targets))].map((f) => f + ".sig"));
  const platforms = {};
  for (const [platform, file] of Object.entries(targets)) {
    if (!assets.has(file) || !sigs.includes(file + ".sig")) {
      console.log(`- ${platform}: thiếu ${assets.has(file) ? file + ".sig" : file}, bỏ qua`);
      continue;
    }
    platforms[platform] = { signature: readFileSync(join(tmp, file + ".sig"), "utf8").trim(), url: url(file) };
    console.log(`+ ${platform}: ${file}`);
  }
  if (Object.keys(platforms).length) {
    const latest = {
      version,
      notes: (release.body || "").trim(),
      pub_date: release.published_at || new Date().toISOString(),
      platforms,
    };
    writeFileSync(join(tmp, "latest.json"), JSON.stringify(latest, null, 2));
    gh("release", "upload", tag, join(tmp, "latest.json"), "--clobber", "--repo", REPO);
    console.log("Đã tải lên latest.json");
  } else {
    console.log("Không có file .sig nào: chưa tạo latest.json (bản này không tự cập nhật được).");
  }

  // ---------------------------------------------------------------- 2. bản sao tên cố định
  const stable = {
    [`Oxpad_${version}_x64-setup.exe`]: "Oxpad_x64-setup.exe",
    [`Oxpad_${version}_x64_en-US.msi`]: "Oxpad_x64.msi",
    [`Oxpad_${version}_universal.dmg`]: "Oxpad_universal.dmg",
    [`Oxpad_${version}_amd64.AppImage`]: "Oxpad_amd64.AppImage",
    [`Oxpad_${version}_aarch64.AppImage`]: "Oxpad_aarch64.AppImage",
    [`Oxpad_${version}_amd64.deb`]: "Oxpad_amd64.deb",
    [`Oxpad_${version}_arm64.deb`]: "Oxpad_arm64.deb",
    [`Oxpad-${version}-1.x86_64.rpm`]: "Oxpad_x86_64.rpm",
    [`Oxpad-${version}-1.aarch64.rpm`]: "Oxpad_aarch64.rpm",
  };
  const got = download(Object.keys(stable));
  const dir = join(tmp, "stable");
  mkdirSync(dir);
  const files = got.map((src) => {
    const dst = join(dir, stable[src]);
    writeFileSync(dst, readFileSync(join(tmp, src)));
    return dst;
  });
  if (files.length) {
    gh("release", "upload", tag, ...files, "--clobber", "--repo", REPO);
    console.log("Đã tải lên bản tên cố định:", readdirSync(dir).join(", "));
  }
  for (const src of Object.keys(stable)) if (!got.includes(src)) console.log(`- chưa có ${src}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
