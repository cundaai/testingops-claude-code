// [sahip 27.11] TestingOps yerel yardımcısı (Claude Code eklentisinin parçası; SDLC tasarımı, ilk sprint).
//
// Anahtar tutmaz. TestingOps'a konuşan her şey (değişiklik kaydı, etki analizi, koşum, durum) Claude'un MCP bağlantısından,
// kişinin kendi oturumuyla gider. Bu araç yalnız MCP'nin yapamadığını yapar:
//   diff          çalışma ağacından değişikliği çıkarır (taban, uç, dirty, diff sha256, yollar, iş anahtarları) → JSON
//   find-build    derlenmiş en yeni APK/AAB/IPA'yı bulur
//   upload-build  paketi MCP'nin verdiği tek kullanımlık biletle yükler
//   runs          koşum kimliklerini `.testingops/runs.json`'da tutar (terminal kapanınca sonuç kaybolmasın)
//
// Bağımlılık yok: Node 18+ ve git yeter.
import { createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// [sahip 28.11] Sürüm tek yerden, eklenti bildiriminden: elle yazılan sabit 0.2.0'da kaldı ve damgaya yanlış araç sürümü girdi.
export const VERSION = (() => {
  try {
    return String(JSON.parse(readFileSync(new URL("../.claude-plugin/plugin.json", import.meta.url), "utf8")).version || "unknown");
  } catch { return "unknown"; }
})();
const ISSUE_KEY_RE = /\b(?:[A-Z][A-Z0-9_]{1,9}-\d+|AB#\d+)\b/g;

function git(cwd, args, { allowFail = false } = {}) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 }).trim();
  } catch (err) {
    if (allowFail) return null;
    const stderr = err && typeof err === "object" && "stderr" in err ? String(err.stderr).trim() : String(err);
    throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
  }
}

function gitBuffer(cwd, args) {
  return execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 512 * 1024 * 1024 });
}

export function repoRoot(cwd = process.cwd()) {
  const root = git(cwd, ["rev-parse", "--show-toplevel"], { allowFail: true });
  if (!root) throw new Error("Not inside a git repository");
  return root;
}

/** [sahip 27.11, SDLC madde 11] Sığ klon mu (`git rev-parse --is-shallow-repository`). Eski git bu bayrağı bilmez: false sayılır. */
export function isShallowRepo(root) {
  return git(root, ["rev-parse", "--is-shallow-repository"], { allowFail: true }) === "true";
}

/**
 * Karşılaştırmanın tabanı: verilen ref, yoksa uzak varsayılan dal, yoksa main/master; merge-base'i alınır.
 * [sahip 27.11, SDLC madde 11] Ref var ama merge-base yerel geçmişte yoksa (sığ klon ya da ilgisiz geçmiş) taban HEAD olur ve
 * `mergeBaseMissing` o ref'i söyler: çağıran değişikliği "history incomplete" işaretler. Eskiden açık ref'te "Base ref not found"
 * deniyordu (ref vardı, yanlış söyleniyordu), otomatik seçimde ise HEAD'e sessizce düşülüyordu.
 */
export function resolveBase(root, explicit) {
  const candidates = explicit ? [explicit] : [];
  if (!explicit) {
    const originHead = git(root, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], { allowFail: true });
    if (originHead) candidates.push(originHead);
    candidates.push("origin/main", "origin/master", "main", "master");
  }
  let mergeBaseMissing = null;
  for (const ref of candidates) {
    if (!git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { allowFail: true })) continue;
    const mb = git(root, ["merge-base", "HEAD", ref], { allowFail: true });
    if (mb) return { ref, sha: mb, mergeBaseMissing: null };
    mergeBaseMissing ??= ref;
  }
  if (explicit && !mergeBaseMissing) throw new Error(`Base ref not found: ${explicit}`);
  // Tek dallı depo: taban HEAD'in kendisi (yalnız kayıtlı olmayan değişiklik görünür).
  return { ref: "HEAD", sha: git(root, ["rev-parse", "HEAD"]), mergeBaseMissing };
}

/** Saf: sığ klon / eksik merge-base uyarısı ve "history incomplete" kararı (computeDiff ve testleri aynı kuralı okur). */
export function historyState({ shallow, base, explicit }) {
  const warnings = [];
  let historyIncomplete = false;
  if (base.mergeBaseMissing) {
    historyIncomplete = true;
    warnings.push(shallow
      ? `Shallow clone: the merge-base of HEAD and ${base.mergeBaseMissing} is not in the local history, so only the working-tree change is reported (history incomplete). Run "git fetch --deepen=200" (repeat, or "git fetch --unshallow") and run "testingops diff" again.`
      : `HEAD and ${base.mergeBaseMissing} have no common commit, so only the working-tree change is reported (history incomplete). Pass the right base with --base <ref>.`);
  } else if (shallow && base.ref === "HEAD" && !explicit) {
    historyIncomplete = true;
    warnings.push(`Shallow clone without a base branch (origin/HEAD, origin/main, main…): only the working-tree change is reported (history incomplete). Run "git fetch --deepen=200 origin <base-branch>" and run "testingops diff" again.`);
  }
  return { historyIncomplete, warnings };
}

/** Uzak adres kimlik bilgisi taşımaz: kullanıcı adı ve parola düşer. */
export function safeRemote(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    u.username = "";
    u.password = "";
    return u.toString().replace(/\/$/, "");
  } catch {
    // scp biçimi (git@host:org/repo.git) kimlik bilgisi taşımaz, olduğu gibi kalır.
    return url.replace(/^[^@/]+@(?=[^:]+:)/, "git@");
  }
}

export function extractIssueKeys(...texts) {
  const keys = [];
  for (const t of texts) {
    for (const m of String(t ?? "").matchAll(ISSUE_KEY_RE)) if (!keys.includes(m[0])) keys.push(m[0]);
  }
  return keys;
}

/**
 * [sahip 28.11] Derleme araçlarının depo içine yazdığı klasörler. İzlenmeyen (ve yok sayılmayan) dosyaları değişikliğe ve özete girmez:
 * Kotlin 2.x her derlemede (daemon hıçkırığında `.kotlin/errors/*.log`) kök dizine yazıyor ve depo `.kotlin/`'i yok saymıyorsa
 * `testingops upload-build` "ağaç damgadan beri değişti" diye her seferinde reddediyordu (eklentinin ilk gerçek denemesi). İzlenen
 * dosyalar bu kuraldan etkilenmez; kaynak kodu bu klasörlerde durmaz.
 */
export const TOOL_OUTPUT_DIRS = new Set([".kotlin", ".gradle", ".cxx", ".externalNativeBuild", ".idea", "DerivedData", "xcuserdata"]);
export const isToolOutput = (path) => String(path).split("/").slice(0, -1).some((segment) => TOOL_OUTPUT_DIRS.has(segment));

/**
 * Değişiklik: tabandan çalışma ağacına izlenen dosyaların diff'i ve izlenmeyen (ama yok sayılmayan) yeni dosyalar. diffSha256 ikisini
 * birden kapsar: aynı commit'te iki farklı yerel değişiklik farklı özet verir, aynı değişiklik aynı özeti.
 */
export function computeDiff(cwd = process.cwd(), opts = {}) {
  const root = repoRoot(cwd);
  const shallow = isShallowRepo(root);
  const base = resolveBase(root, opts.base);
  const { historyIncomplete, warnings } = historyState({ shallow, base, explicit: opts.base });
  const headSha = git(root, ["rev-parse", "HEAD"]);
  const branch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"], { allowFail: true });
  // -z: satır kırpılmaz ve yol tırnaklanmaz ("XY yol\0", yeniden adlandırmada ardından eski yol).
  const statusRaw = gitBuffer(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).toString("utf8");
  const uncommittedPaths = [];
  const parts = statusRaw.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (entry.length < 4) continue;
    const path = entry.slice(3);
    if (entry.startsWith("??") && isToolOutput(path)) continue;  // [sahip 28.11] derleme aracının çıktısı
    if (!path.startsWith(".testingops/") && !uncommittedPaths.includes(path)) uncommittedPaths.push(path);
    if (entry[0] === "R" || entry[0] === "C") i++;  // eski yol
  }
  uncommittedPaths.sort();
  const dirty = uncommittedPaths.length > 0;

  const tracked = git(root, ["diff", "--name-only", "-z", base.sha]).split("\0").filter(Boolean);
  const untrackedAll = git(root, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean)
    .filter((p) => !p.startsWith(".testingops/"));
  const toolOutput = untrackedAll.filter(isToolOutput).sort();
  const untracked = untrackedAll.filter((p) => !isToolOutput(p));
  const changedPaths = [...new Set([...tracked, ...untracked])].sort();

  let diffSha256 = null;
  if (changedPaths.length > 0) {
    const h = createHash("sha256");
    h.update(gitBuffer(root, ["diff", "--binary", "--no-color", "--no-ext-diff", base.sha]));
    for (const p of [...untracked].sort()) {
      h.update(`\0untracked\0${p}\0`);
      h.update(readFileSync(join(root, p)));
    }
    diffSha256 = h.digest("hex");
  }

  const messages = base.sha === headSha ? "" : git(root, ["log", "--format=%s%n%b", `${base.sha}..HEAD`], { allowFail: true }) ?? "";
  return {
    repository: safeRemote(git(root, ["remote", "get-url", "origin"], { allowFail: true })),
    branch: branch && branch !== "HEAD" ? branch : null,
    baseRef: base.ref,
    baseSha: base.sha,
    headSha,
    dirty,
    // Commit'lenmiş değişiklik de diff'e girer; dirty false iken özet yine taban..HEAD'i ayırt eder.
    diffSha256,
    changedPaths,
    issueKeys: extractIssueKeys(branch, messages),
    uncommittedPaths,
    // [sahip 27.11, SDLC madde 11] Sığ klon ve eksik merge-base: testCreateChangeSet'e `historyIncomplete` olduğu gibi gider, sunucu
    // güveni düşürür. Uyarılar insan içindir (stderr'e de yazılır).
    shallow,
    historyIncomplete,
    warnings,
    // [sahip 28.11, DEC-0093] Bildiren araç: Code Changes ekranı aynı commit'i hangi araçların bildirdiğini gösterir.
    client: { name: "claude-code", version: VERSION },
    // [sahip 28.11] Değişikliğe girmeyen derleme aracı çıktısı (görünsün diye; en çok 20). Kalıcı çözüm depoda yok saymaktır.
    ...(toolOutput.length > 0 ? { toolOutputIgnored: toolOutput.slice(0, 20), toolOutputIgnoredCount: toolOutput.length } : {}),
  };
}

const BUILD_EXT = [".apk", ".aab", ".apks", ".ipa"];

/** Bir klasörün içindeki en yeni dosya zamanı ve toplam boyut (klasörün kendi zamanı içerik değişince güncellenmez). */
function bundleStats(dir) {
  let newest = 0;
  let bytes = 0;
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { const st = statSync(p); newest = Math.max(newest, st.mtimeMs); bytes += st.size; }
    }
  };
  walk(dir);
  return { mtimeMs: newest || statSync(dir).mtimeMs, bytes };
}

/**
 * Derlenmiş en yeni paket. Android'de build/outputs altı, iOS'ta .ipa; node_modules ve .git taranmaz.
 * [sahip 28.11] Simülatör derlemesi bir `.app` KLASÖRÜDÜR (Xcode `Debug-iphonesimulator/<Ad>.app`): o da bulunur (`kind: "app-bundle"`),
 * içine inilmez (iç içe paketler sayılmaz) ve `upload-build` onu zip'leyerek yükler. Gerçek bir simülatör derlemesinde yardımcı onu
 * bulamıyordu.
 */
export function findBuilds(dir = process.cwd(), { maxDepth = 8 } = {}) {
  const found = [];
  const walk = (d, depth) => {
    if (depth > maxDepth) return;
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === "node_modules" || e.name === ".git" || e.name === ".gradle") continue;
      const p = join(d, e.name);
      if (e.isDirectory() && e.name.endsWith(".app")) found.push({ path: p, kind: "app-bundle", ...bundleStats(p) });
      else if (e.isDirectory()) walk(p, depth + 1);
      else if (BUILD_EXT.some((x) => e.name.endsWith(x))) found.push({ path: p, kind: "file", mtimeMs: statSync(p).mtimeMs, bytes: statSync(p).size });
    }
  };
  walk(resolve(dir), 0);
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

// ───────────── simülatör .app'ini zip'leme (bağımlılıksız) ─────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * [sahip 28.11] Klasörü (ör. `DemoPay.app`) üst adıyla birlikte sıkıştırmasız bir zip'e yazar: `DemoPay.app/…`. Unix izinleri korunur
 * (çalıştırılabilir ikili, cihaza kurulunca çalışabilsin). Tarihler sabittir (aynı içerik aynı bayt). 4 GB üstü (zip64) desteklenmez.
 */
export function zipDirectory(dir, outFile) {
  const root = resolve(dir);
  const top = basename(root);
  const files = [];
  const walk = (d, rel) => {
    files.push({ name: `${rel}/`, dir: true, mode: statSync(d).mode });
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(d, e.name);
      const st = statSync(p);  // bağlantı izlenir: paket içeriği yüklenir
      if (st.isDirectory()) walk(p, `${rel}/${e.name}`);
      else files.push({ name: `${rel}/${e.name}`, dir: false, mode: st.mode, path: p });
    }
  };
  walk(root, top);
  const chunks = [];
  const central = [];
  let offset = 0;
  const DOS_TIME = 0, DOS_DATE = (1 << 5) | 1;  // 1980-01-01 00:00
  for (const f of files) {
    const data = f.dir ? Buffer.alloc(0) : readFileSync(f.path);
    if (offset + data.length > 0xfffffff0) throw new Error("the app bundle is larger than 4 GB; zip it yourself and upload the zip");
    const name = Buffer.from(f.name, "utf8");
    const crc = f.dir ? 0 : crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(0, 8);
    local.writeUInt16LE(DOS_TIME, 10); local.writeUInt16LE(DOS_DATE, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    chunks.push(local, name, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE((3 << 8) | 20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(0, 10); cen.writeUInt16LE(DOS_TIME, 12); cen.writeUInt16LE(DOS_DATE, 14); cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(name.length, 28);
    cen.writeUInt16LE(0, 30); cen.writeUInt16LE(0, 32); cen.writeUInt16LE(0, 34); cen.writeUInt16LE(0, 36);
    cen.writeUInt32LE(((((f.dir ? 0o040000 : 0o100000) | (f.mode & 0o7777)) << 16) | (f.dir ? 0x10 : 0)) >>> 0, 38);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += local.length + name.length + data.length;
  }
  const cenBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(offset, 16);
  writeFileSync(outFile, Buffer.concat([...chunks, cenBuf, end]));
  return { path: outFile, entries: files.length };
}

/**
 * [sahip 28.11] Koşumun tekrar anahtarı tek yerden: `cs-<changeSetId>-<sha256(sıralı case kimlikleri virgülle[, "|build:" + build])[0..12]>`.
 * Skill bunu metinden hesaplatıyordu; ayraç ve kodlama yazmadığı için iki oturum aynı seçime farklı anahtar üretebilirdi. Build kimliği
 * anahtara girer: ikinci denemede yeni APK'yla gelen istek eski build'in bitmiş koşumunu "o koşum" diye aldı.
 */
export function runRequestKey(changeSetId, caseIds, buildId = null, { local = null, now = Date.now() } = {}) {
  if (!changeSetId) throw new Error("request-key needs the change set id");
  const ids = [...new Set((caseIds ?? []).map((id) => String(id).trim()).filter(Boolean))].sort();
  if (ids.length === 0) throw new Error("request-key needs at least one case id");
  const material = buildId ? `${ids.join(",")}|build:${buildId}` : ids.join(",");
  const key = `cs-${changeSetId}-${createHash("sha256").update(material, "utf8").digest("hex").slice(0, 12)}`;
  // [sahip 11.12, FEAT-0524] Local koşumun tünel bileti yalnız ilk cevapta bir kez verilir: aynı anahtarla dönen eski koşumun tüneli
  // kapanmıştır, yeniden verilemez (IntelliJ de her Local koşuma yeni anahtar verir: `<anahtar>:local:<zaman>`).
  return local ? `${key}:local:${now}` : key;
}

/** [sahip 11.12, FEAT-0524] Local koşumun adresi yalnız bu makinedir (sunucudaki kural: packages/shared/src/local-run.ts). */
const LOCAL_URL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function localAddress(raw) {
  let u;
  try { u = new URL(String(raw ?? "").trim()); } catch { throw new Error(`not an address: ${raw}`); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`${raw}: use http:// or https://`);
  if (!LOCAL_URL_HOSTS.has(u.hostname)) throw new Error(`${raw}: a local run reaches only localhost, 127.0.0.1 or [::1] on this machine`);
  const port = Number(u.port || (u.protocol === "https:" ? 443 : 80));
  return { baseUrl: `${u.protocol}//${u.host}`, port };
}

/**
 * [sahip 11.12, FEAT-0524 ölçüt 11'in Claude Code karşılığı] Koşumdan önce yerel adres yanıt veriyor mu, ne yanıt veriyor: yalnız
 * loopback'e `GET /`, yönlendirme izlenmez, çerez gitmez, en çok ~2 sn. Ek portlar yalnız TCP ile yoklanır. Hiçbir şey başlatılmaz.
 */
export async function probeLocal({ url, ports = [], fetchImpl = globalThis.fetch, connectImpl = tcpAnswers, timeoutMs = 2000 }) {
  const { baseUrl, port } = localAddress(url);
  const out = { baseUrl, port, answers: false, status: null, title: null, looksLikeWebApp: false, ports: [] };
  try {
    const res = await fetchImpl(`${baseUrl}/`, { redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(timeoutMs) });
    out.answers = true;
    out.status = res.status;
    const type = String(res.headers?.get?.("content-type") ?? "");
    const body = type.includes("html") ? (await res.text()).slice(0, 64 * 1024) : "";
    const m = body.match(/<title[^>]*>([^<]{0,200})<\/title>/i);
    out.title = m ? m[1].replace(/\s+/g, " ").trim() || null : null;
    out.looksLikeWebApp = Boolean(out.title) || (res.status >= 300 && res.status < 400) || type.includes("json") || (res.status >= 200 && res.status < 300);
  } catch (err) {
    out.reason = err?.name === "TimeoutError" ? "timeout" : "nothing_answers";
  }
  for (const p of [...new Set((ports ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 65536 && n !== port))]) {
    out.ports.push({ port: p, answers: await connectImpl(p, timeoutMs) });
  }
  return out;
}

async function tcpAnswers(port, timeoutMs) {
  const { connect } = await import("node:net");
  return new Promise((done) => {
    const sock = connect({ host: "127.0.0.1", port });
    const end = (ok) => { sock.destroy(); done(ok); };
    sock.setTimeout(timeoutMs, () => end(false));
    sock.once("connect", () => end(true));
    sock.once("error", () => end(false));
  });
}

export function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/** Biletle yükleme. Belirteç komut satırında değil ortam değişkeninde ya da stdin'de gelir (süreç listesinde görünmesin). */
export async function uploadBuild({ url, token, file, fetchImpl = globalThis.fetch }) {
  if (!url) throw new Error("--url is required (uploadUrl from testRequestBuildUpload)");
  if (!token || !token.startsWith("tobt_")) throw new Error("upload token missing: set TESTINGOPS_UPLOAD_TOKEN or pipe it on stdin with --token-stdin");
  if (!file || !existsSync(file)) throw new Error(`package file not found: ${file}`);
  // [sahip 28.11] Simülatör .app klasörü zip'lenip yüklenir (TestingOps zip'lenmiş .app'i iOS paketi sayar ve damgasını okur).
  if (statSync(file).isDirectory()) {
    if (!file.replace(/\/+$/, "").endsWith(".app")) throw new Error(`${file} is a folder, not a package (only an .app bundle is zipped)`);
    const zipped = join(mkdtempSync(join(tmpdir(), "testingops-app-")), `${basename(file.replace(/\/+$/, ""))}.zip`);
    zipDirectory(file, zipped);
    return { ...(await uploadBuild({ url, token, file: zipped, fetchImpl })), zippedFrom: file };
  }
  const sha256 = sha256File(file);
  const form = new FormData();
  form.append("file", new Blob([readFileSync(file)]), basename(file));
  const res = await fetchImpl(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 500) }; }
  if (!res.ok) {
    const err = new Error(`upload failed (${res.status}): ${body?.error ?? text.slice(0, 200)}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  const serverSha = body?.build?.sha256;
  if (serverSha && serverSha !== sha256) throw new Error(`server stored sha256 ${serverSha} but the local file is ${sha256}`);
  return { sha256, bytes: statSync(file).size, ...body };
}

/**
 * [sahip 04.12] Dosya Blob olarak: Node 19.8+ `openAsBlob` ile diskten okunur (belleğe alınmaz); eklenti Node 18.17'yi de
 * desteklediği için orada dosya belleğe okunur. `openAsBlob` adla içe aktarılmaz: Node 18'de modül hiç yüklenmezdi.
 */
export async function fileBlob(file, fsModule = fs) {
  if (typeof fsModule.openAsBlob === "function") return fsModule.openAsBlob(file);
  return new Blob([fsModule.readFileSync(file)]);
}

/**
 * [sahip 04.12] Talebe büyük ek (ekran kaydı, uzun günlük): requestAttachmentUpload'un verdiği tek kullanımlık biletle. Dosya
 * belleğe alınmadan gider (openAsBlob); sunucunun kaydettiği sha256 yerel dosyayla karşılaştırılır.
 */
export async function uploadAttachment({ url, token, file, fetchImpl = globalThis.fetch }) {
  if (!url) throw new Error("--url is required (uploadUrl from requestAttachmentUpload)");
  if (!token || !token.startsWith("tort_")) throw new Error("attachment ticket token missing: set TESTINGOPS_UPLOAD_TOKEN or pipe it on stdin with --token-stdin");
  if (!file || !existsSync(file)) throw new Error(`file not found: ${file}`);
  if (statSync(file).isDirectory()) throw new Error(`${file} is a folder; zip it first and attach the zip`);
  const sha256 = sha256File(file);
  const form = new FormData();
  form.append("file", await fileBlob(file), basename(file));
  const res = await fetchImpl(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 500) }; }
  if (!res.ok) {
    const err = new Error(`upload failed (${res.status}): ${body?.error ?? text.slice(0, 200)}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  if (body?.sha256 && body.sha256 !== sha256) throw new Error(`server stored sha256 ${body.sha256} but the local file is ${sha256}`);
  return { sha256, bytes: statSync(file).size, attachment: body };
}

// ───────────── build damgası (.testingops/build-provenance.json) ─────────────
//
// [sahip 27.11, F1] Derlemeden ÖNCE yazılır; Gradle başlatma betiği (gradle/testingops-provenance.init.gradle) onu pakete
// assets/testingops/build-provenance.json olarak koyar. TestingOps yüklemede gömülü damgayı beyanla karşılaştırır. Özet tek yerden,
// computeDiff'ten gelir: Gradle tarafında ikinci bir hesap yok. Yüklemeden önce ağaç yeniden hesaplanır; damgadan beri değiştiyse
// paket o kodu taşımıyordur ve yükleme yapılmaz.

export const STAMP_SCHEMA = "testingops.build-provenance/1";

export function stampFile(root) {
  return join(root, ".testingops", "build-provenance.json");
}

/** Çalışma ağacının damgası: commit, kayıtlı olmayan değişiklik ve diff özeti. */
export function writeStamp(cwd = process.cwd(), opts = {}) {
  const diff = computeDiff(cwd, opts);
  const root = repoRoot(cwd);
  const stamp = {
    schema: STAMP_SCHEMA,
    baseSha: diff.baseSha,
    headSha: diff.headSha,
    dirty: diff.dirty,
    diffSha256: diff.diffSha256,
    stampedAt: new Date().toISOString(),
    tool: `testingops-cli/${VERSION}`,
  };
  mkdirSync(join(root, ".testingops"), { recursive: true });
  ensureExcluded(root);
  writeFileSync(stampFile(root), `${JSON.stringify(stamp, null, 2)}\n`);
  // [sahip 28.11] Yollar ayrı dosyada: damga pakete gömülür, değişen dosyaların adları pakete girmesin. Ret mesajı bunu okur.
  writeFileSync(stampPathsFile(root), `${JSON.stringify({ diffSha256: diff.diffSha256, changedPaths: diff.changedPaths }, null, 2)}\n`);
  return { path: stampFile(root), ...stamp };
}

export function stampPathsFile(root) {
  return join(root, ".testingops", "stamp-paths.json");
}

function readStampPaths(root, stamp) {
  try {
    const raw = JSON.parse(readFileSync(stampPathsFile(root), "utf8"));
    return raw?.diffSha256 === stamp.diffSha256 && Array.isArray(raw.changedPaths) ? raw.changedPaths : null;
  } catch { return null; }
}

export function readStamp(root) {
  const f = stampFile(root);
  if (!existsSync(f)) return null;
  const stamp = JSON.parse(readFileSync(f, "utf8"));
  if (stamp?.schema !== STAMP_SCHEMA) throw new Error(`${f} is not a build stamp written by testingops stamp`);
  return stamp;
}

/**
 * Ağaç damgadan beri aynı mı? Aynı tabana göre yeniden hesaplanır. Farklıysa paket damganın kodunu taşımıyor olabilir: derleme
 * damgadan sonra değişen dosyaları içerir ya da içermez, ikisi de ayırt edilemez.
 */
export function checkStampCurrent(cwd = process.cwd()) {
  const root = repoRoot(cwd);
  const stamp = readStamp(root);
  if (!stamp) return { stamp: null, current: null, same: null };
  const now = computeDiff(cwd, { base: stamp.baseSha });
  const changed = ["headSha", "dirty", "diffSha256"].filter((k) => (now[k] ?? null) !== (stamp[k] ?? null));
  // [sahip 28.11] Hangi yollar: damgadan sonra eklenen ya da çıkan yollar; küme aynıysa içerik değişmiştir (yollar damgada yoksa bilinmez).
  let pathsChanged = null;
  const stampedPaths = readStampPaths(root, stamp);
  if (stampedPaths) {
    const before = new Set(stampedPaths);
    const after = new Set(now.changedPaths);
    pathsChanged = {
      added: now.changedPaths.filter((p) => !before.has(p)),
      removed: stampedPaths.filter((p) => !after.has(p)),
    };
  }
  return { stamp, current: { headSha: now.headSha, dirty: now.dirty, diffSha256: now.diffSha256 }, same: changed.length === 0, changed, pathsChanged };
}

// ───────────── koşum durumu (.testingops/runs.json) ─────────────

function stateFile(root) {
  return join(root, ".testingops", "runs.json");
}

/** `.testingops/` yalnız yerel kalır: depoya girmesin diye .git/info/exclude'a bir kez eklenir (paylaşılan .gitignore'a dokunmaz). */
function ensureExcluded(root) {
  const gitDir = git(root, ["rev-parse", "--git-common-dir"], { allowFail: true });
  if (!gitDir) return;
  const exclude = join(resolve(root, gitDir), "info", "exclude");
  const line = ".testingops/";
  const current = existsSync(exclude) ? readFileSync(exclude, "utf8") : "";
  if (current.split("\n").some((l) => l.trim() === line)) return;
  mkdirSync(join(resolve(root, gitDir), "info"), { recursive: true });
  appendFileSync(exclude, `${current && !current.endsWith("\n") ? "\n" : ""}${line}\n`);
}

export function readRuns(root) {
  const f = stateFile(root);
  if (!existsSync(f)) return [];
  const parsed = JSON.parse(readFileSync(f, "utf8"));
  return Array.isArray(parsed.runs) ? parsed.runs : [];
}

export function addRun(root, run) {
  if (!run.executionId) throw new Error("executionId is required");
  const runs = readRuns(root).filter((r) => r.executionId !== run.executionId);
  runs.unshift({ ...run, recordedAt: new Date().toISOString() });
  mkdirSync(join(root, ".testingops"), { recursive: true });
  writeFileSync(stateFile(root), `${JSON.stringify({ version: 1, runs: runs.slice(0, 50) }, null, 2)}\n`);
  ensureExcluded(root);
  return runs[0];
}

// ───────────── depo ayarı (.testingops/config.json) ─────────────

// [sahip 08.12, FEAT-0524] runTarget ("local" ya da ortam kimliği), localUrl, localPorts, localDataFrom: IDE'den Local koşumun son seçimi.
const CONFIG_KEYS = ["projectId", "projectName", "companyId", "defaultBranch", "environmentId", "buildCommand", "runTarget", "localUrl", "localPorts", "localDataFrom"];

export function readConfig(root) {
  const f = join(root, ".testingops", "config.json");
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
}

export function setConfig(root, key, value) {
  if (!CONFIG_KEYS.includes(key)) throw new Error(`unknown setting ${key}; one of ${CONFIG_KEYS.join(", ")}`);
  const next = { ...readConfig(root), [key]: value };
  mkdirSync(join(root, ".testingops"), { recursive: true });
  writeFileSync(join(root, ".testingops", "config.json"), `${JSON.stringify(next, null, 2)}\n`);
  ensureExcluded(root);
  return next;
}

// ───────────── [sahip 11.12, FEAT-0524 ölçüt 15] mühürlü tünel bileti ─────────────
//
// Claude Code'da testExecuteTests'in cevabını model okur; tünel bileti oradan düz geçmemeli. Yardımcı her Local koşum için bir X25519
// anahtar çifti üretir: açık anahtar (`ticketKey`) Claude üzerinden sunucuya gider, gizli anahtar yalnız bu makinede
// `.testingops/tunnel-keys/<keyId>.json` (0600, git dışı) durur ve mühür açılınca silinir. Yapı `age`in X25519 alıcısıyla aynıdır;
// sabitler sunucudaki sealLocalTunnelTicket ile aynı (server/src/services/test-execution/local-tunnel.ts).
export const SEALED_TICKET_ALG = "X25519-HKDF-SHA256-A256GCM";
const SEALED_TICKET_INFO = "testingops local tunnel ticket v1";
const KEY_ID_RE = /^[0-9a-f]{16}$/;

function tunnelKeyPath(root, keyId) {
  if (!KEY_ID_RE.test(String(keyId ?? ""))) throw new Error("--key-id must be the keyId testingops tunnel-key printed");
  return join(root, ".testingops", "tunnel-keys", `${keyId}.json`);
}

/** Yeni anahtar çifti; gizli anahtar diske (0600), açık anahtar ve kimliği çıktıya. */
export function createTunnelKey(root) {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  const keyId = randomBytes(8).toString("hex");
  const dir = join(root, ".testingops", "tunnel-keys");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  ensureExcluded(root);
  writeFileSync(tunnelKeyPath(root, keyId), `${JSON.stringify(privateKey.export({ format: "jwk" }))}\n`, { mode: 0o600, flag: "wx" });
  return { keyId, ticketKey: String(publicKey.export({ format: "jwk" }).x) };
}

/** Mührü açar. `aad` tünelin adresidir: başka tünelin mührü açılmaz. */
export function openSealedTicket(sealed, privateJwk, tunnelUrl) {
  if (!sealed || sealed.alg !== SEALED_TICKET_ALG) throw new Error(`sealed ticket: unknown alg ${sealed?.alg ?? "(none)"}`);
  const privateKey = createPrivateKey({ key: privateJwk, format: "jwk" });
  const epk = createPublicKey({ key: { kty: "OKP", crv: "X25519", x: sealed.epk }, format: "jwk" });
  const shared = diffieHellman({ privateKey, publicKey: epk });
  const salt = Buffer.concat([Buffer.from(sealed.epk, "base64url"), Buffer.from(privateJwk.x, "base64url")]);
  const key = Buffer.from(hkdfSync("sha256", shared, salt, SEALED_TICKET_INFO, 32));
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64url"));
  decipher.setAAD(Buffer.from(String(tunnelUrl), "utf8"));
  decipher.setAuthTag(Buffer.from(sealed.tag, "base64url"));
  try {
    return Buffer.concat([decipher.update(Buffer.from(sealed.ct, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("sealed ticket: it does not open with this key for this tunnel (wrong key, wrong tunnel or altered)");
  }
}

/** Diskteki gizli anahtarla mührü açar ve anahtarı siler (tek kullanımlık; açılamasa da silinir). */
export function openSealedTicketWithKeyFile(root, keyId, sealed, tunnelUrl) {
  const path = tunnelKeyPath(root, keyId);
  if (!existsSync(path)) throw new Error(`no tunnel key ${keyId} on this machine: run testingops tunnel-key before starting the local run`);
  try {
    return openSealedTicket(sealed, JSON.parse(readFileSync(path, "utf8")), tunnelUrl);
  } finally {
    fs.rmSync(path, { force: true });
  }
}

// ───────────── [sahip 11.12, FEAT-0519 ölçüt 42] koşum bitene kadar bekleme ─────────────
//
// Claude Code arka plandaki Bash komutu bitince oturuma haber verir. `wait`, koşumun 30 dakikalık salt okunur canlı izleme
// bağlantısını (testCreateLiveLink; kişiye zaten gösterilen bağlantı, case içeriği ve kanıt taşımaz) 15 sn'de bir okur, durum
// değişince bir JSON satırı yazar ve koşum bitince çıkar. Yeni bir belirteç türü yok; yalnız o bağlantının JSON ucu okunur.
const RUN_ACTIVE = new Set(["pending", "queued", "provisioning", "running"]);

/** Bağlantı `/live/<token>` biçiminde olmalı (https; yerel kurulumda http://localhost). JSON ucu `/api/live-links/<token>`. */
export function liveLinkApi(raw) {
  let u;
  try { u = new URL(String(raw ?? "")); } catch { throw new Error(`not a live link: ${raw}`); }
  const local = u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !local) throw new Error("the live link must be https (the url testCreateLiveLink returned)");
  const m = u.pathname.match(/^\/live\/([A-Za-z0-9_-]{16,200})$/);
  if (!m || u.search || u.hash || u.username || u.password) throw new Error("not a TestingOps live link: expected <server>/live/<token>, as testCreateLiveLink returned it");
  return `${u.origin}/api/live-links/${m[1]}`;
}

/** Bir okuma: koşumun özeti ya da bağlantının süresi doldu. */
export async function readLiveLink(api, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(api, { headers: { accept: "application/json" }, redirect: "error", credentials: "omit", signal: AbortSignal.timeout(15000) });
  if (res.status === 404 || res.status === 410) return { expired: true };
  if (!res.ok) return { error: `HTTP ${res.status}` };
  const j = await res.json();
  const cases = Array.isArray(j.cases) ? j.cases : [];
  return {
    executionKey: j.executionKey ?? null, status: String(j.status ?? "unknown"), passed: j.passed ?? 0, failed: j.failed ?? 0,
    progress: j.progress ?? null, live: Array.isArray(j.live) ? j.live : [],
    cases: cases.map((c) => ({ identifier: c.identifier, status: c.status })),
  };
}

/** Koşum bitene ya da bağlantının süresi dolana kadar okur; her değişiklikte `onEvent`. Dönüş: çıkış kodu (0 bitti, 3 süre doldu). */
export async function waitForRun({ link, everyMs = 15000, fetchImpl = globalThis.fetch, onEvent = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), maxErrors = 8 }) {
  const api = liveLinkApi(link);
  let last = null;
  let errors = 0;
  for (;;) {
    let snap;
    try { snap = await readLiveLink(api, fetchImpl); } catch (err) { snap = { error: err instanceof Error ? err.message : String(err) }; }
    if (snap.expired) { onEvent({ event: "link_expired", note: "the live link expired (30 minutes): create a new one with testCreateLiveLink and wait again" }); return 3; }
    if (snap.error) {
      errors += 1;
      if (errors >= maxErrors) { onEvent({ event: "error", reason: snap.error }); return 4; }
    } else {
      errors = 0;
      const key = JSON.stringify([snap.status, snap.passed, snap.failed, snap.live, snap.cases.map((c) => c.status)]);
      if (key !== last) { onEvent({ event: RUN_ACTIVE.has(snap.status) ? "progress" : "finished", ...snap }); last = key; }
      if (!RUN_ACTIVE.has(snap.status)) return 0;
    }
    await sleep(everyMs);
  }
}

// ───────────── komut satırı ─────────────

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2);
      if (v !== undefined) out[k] = v;
      else if (argv[i + 1] && !argv[i + 1].startsWith("--")) out[k] = argv[++i];
      else out[k] = true;
    } else out._.push(a);
  }
  return out;
}

// ─── [sahip 16.12, köprü #218] Cihazda ölçülen kapsamın dosyaları → CoverOps ─────────────────────────────────────────────────
//
// Android koşumunun kapsam parçalarını (JaCoCo exec + CoverOps json) RunningOps toplar; TestingOps taze indirme adreslerini
// `testGetRunCoverageFiles` ile verir. Parçaları satıra çevirmek o build'in sınıf dosyalarını ister: bu makinede, build'in kendisi
// varken. `coverage-pull` cevabı stdin'den alır, dosyaları indirir, boyut ve sha256'yı doğrular ve CoverOps'un kendi komutunu
// (`coverageops android-pull --from … --run-key … --service android`) çalıştırır. Eksik dosyası olan case sessiz geçmez: adı ve
// nedeni yazılır, çıkış kodu 5 olur (dönüştürülebilenler yine dönüştürülür).

const COVERAGE_NAME_RE = /^[\w.@-]{1,200}$/;
const COVERAGE_MAX_BYTES = 64 * 1024 * 1024;

/** testGetRunCoverageFiles cevabını doğrular: indirilecek dosyalar, eksik case'ler, runKey ve parça. Saf. */
export function coverageManifest(raw) {
  const m = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!m || typeof m !== "object") throw new Error("coverage-pull expects the testGetRunCoverageFiles answer as JSON on stdin");
  const missing = Array.isArray(m.missing) ? m.missing.map((x) => ({ caseId: String(x?.caseId ?? ""), reason: String(x?.reason ?? "") })) : [];
  if (m.status === "not_measured" || m.status === "not_device") return { runKey: null, shard: null, files: [], missing, status: m.status, reason: String(m.reason ?? "") };
  if (typeof m.runKey !== "string" || !m.runKey || typeof m.shard !== "string" || !m.shard) throw new Error("the answer has no runKey or shard");
  const files = [];
  const seen = new Set();
  for (const c of Array.isArray(m.cases) ? m.cases : []) {
    for (const f of Array.isArray(c?.files) ? c.files : []) {
      if (typeof f?.name !== "string" || !COVERAGE_NAME_RE.test(f.name)) throw new Error(`a coverage file has an unsafe name: ${String(f?.name).slice(0, 80)}`);
      if (typeof f.url !== "string" || !/^https:\/\//.test(f.url)) throw new Error(`${f.name}: the download address is not https`);
      if (!/^[0-9a-f]{64}$/i.test(String(f.sha256)) || !Number.isFinite(f.size) || f.size < 0 || f.size > COVERAGE_MAX_BYTES) throw new Error(`${f.name}: size or sha256 is missing or out of range`);
      if (seen.has(f.name)) throw new Error(`two cases name the same coverage file ${f.name}`);
      seen.add(f.name);
      files.push({ caseId: String(c.caseId ?? ""), name: f.name, size: f.size, sha256: String(f.sha256).toLowerCase(), url: f.url });
    }
  }
  return { runKey: m.runKey, shard: m.shard, files, missing, status: String(m.status ?? "") };
}

/** Dosyaları `dir`'e indirir; boyutu ya da sha256'sı tutmayan dosya yazılmaz ve hata olur. */
export async function downloadCoverageFiles(files, dir, { fetchImpl = globalThis.fetch } = {}) {
  mkdirSync(dir, { recursive: true });
  let bytes = 0;
  for (const f of files) {
    const res = await fetchImpl(f.url, { redirect: "follow" });
    if (!res.ok) throw new Error(`${f.name}: download answered ${res.status} (addresses are valid for one hour; read testGetRunCoverageFiles again)`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length !== f.size) throw new Error(`${f.name}: expected ${f.size} bytes, got ${buf.length}`);
    const sha = createHash("sha256").update(buf).digest("hex");
    if (sha !== f.sha256) throw new Error(`${f.name}: sha256 does not match (expected ${f.sha256}, got ${sha})`);
    writeFileSync(join(dir, f.name), buf);
    bytes += buf.length;
  }
  return { files: files.length, bytes };
}

/** CoverOps'un dönüştürme ve yükleme komutu (argümanlar; kabuk yok). */
export function coverageConvertArgs({ dir, module, runKey, shard }) {
  return ["android-pull", "--from", dir, "--module", module, "--run-key", runKey, "--service", shard];
}

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8").trim();
}

const USAGE = `testingops ${VERSION} — local helper for the TestingOps Claude Code plugin

  testingops diff [--base <ref>]                 change of the working tree as JSON (for testCreateChangeSet)
  testingops stamp [--base <ref>]                write .testingops/build-provenance.json before building (Gradle init script
                                                 gradle/testingops-provenance.init.gradle puts it into the package)
  testingops find-build [--dir <path>]           newest built package (.apk .aab .apks .ipa)
  testingops upload-build --url <uploadUrl> --file <package> [--token-stdin]
                                                 upload with a one-time ticket (token from TESTINGOPS_UPLOAD_TOKEN or stdin)
  testingops upload-attachment --url <uploadUrl> --file <path> [--token-stdin]
                                                 attach a large file to a request with a one-time ticket from
                                                 requestAttachmentUpload (token from TESTINGOPS_UPLOAD_TOKEN or stdin)
  testingops request-key <changeSetId> [--build <buildId>] [--local <localUrl>] <caseId>…
                                                 the run's requestKey (same selection and build, same key; for testExecuteTests;
                                                 a local run gets a new key every time: its tunnel ticket is given once)
  testingops probe --url http://localhost:3000 [--ports 8081,8082]
                                                 does the local app answer (status, page title)? loopback only, nothing started
  testingops runs add <executionId> [--key <EXE-…>] [--change-set <id>] [--project <id>] [--note <text>]
  testingops runs list | runs last               runs remembered in .testingops/runs.json
  testingops wait --link <live link url>         wait until the run ends (reads its read-only live link every 15 s; one JSON
                                                 line per change; exit 0 when it ended, 3 when the 30-minute link expired)
  testingops tunnel-key                          a one-time key pair for a local run: prints keyId and ticketKey (pass ticketKey
                                                 as local.ticketKey; the private key stays in .testingops/tunnel-keys, 0600)
  testingops tunnel --url <localTunnel.url> --ports 8080[,8081] [--ticket-stdin | --sealed-stdin --key-id <keyId>]
                                                 keep a local run's tunnel open until the run ends (ticket from stdin or
                                                 TESTINGOPS_TUNNEL_TICKET, or localTunnel.sealedTicket as JSON on stdin, opened
                                                 with that key and the key deleted); reaches only 127.0.0.1/::1 on those ports
  testingops coverage-pull [--module <app dir>] [--dir <folder>] [--no-convert] [--coverageops <path>]
                                                 the testGetRunCoverageFiles answer on stdin: download a device run's coverage
                                                 files, check size and sha256, then convert and upload them to CoverOps with
                                                 \`coverageops android-pull\` under the run's runKey (exit 5: a case's files are missing)
  testingops config [get] | config set <key> <value>
                                                 repo settings in .testingops/config.json (${CONFIG_KEYS.join(", ")})
`;

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const [cmd, sub, arg] = args._;
  const print = (v) => process.stdout.write(`${JSON.stringify(v, null, 2)}\n`);
  switch (cmd) {
    case "diff": {
      const d = computeDiff(process.cwd(), { base: typeof args.base === "string" ? args.base : undefined });
      for (const w of d.warnings) process.stderr.write(`warning: ${w}\n`);
      print(d);
      return 0;
    }
    case "find-build": {
      const builds = findBuilds(typeof args.dir === "string" ? args.dir : process.cwd());
      if (builds.length === 0) { print({ build: null, reason: "No .apk, .aab, .apks or .ipa found. Build the app first." }); return 1; }
      const root = (() => { try { return repoRoot(); } catch { return process.cwd(); } })();
      // [sahip 28.11] Damgadan sonra mı derlendi: skill'in "damgadan sonra" denetimi elle saat hesabı istemesin.
      const stamp = (() => { try { return readStamp(root); } catch { return null; } })();
      const b = builds[0];
      print({
        build: {
          ...b, path: relative(root, b.path) || b.path, modifiedAt: new Date(b.mtimeMs).toISOString(),
          // .app klasörünün özeti yoktur: upload-build onu zip'ler, sunucu zip'in sha256'sını kaydeder.
          sha256: b.kind === "app-bundle" ? null : sha256File(b.path),
          ...(stamp?.stampedAt ? { newerThanStamp: b.mtimeMs > Date.parse(stamp.stampedAt) } : {}),
        },
        others: builds.length - 1,
      });
      return 0;
    }
    case "stamp":
      print(writeStamp(process.cwd(), { base: typeof args.base === "string" ? args.base : undefined }));
      return 0;
    case "upload-build": {
      // [sahip 27.11, F1] Damga varsa ağaç ondan beri değişmemiş olmalı; değiştiyse paket hangi kodu taşıdığı belirsizdir.
      const check = (() => { try { return checkStampCurrent(); } catch (err) { if (/not a git repository/i.test(String(err))) return null; throw err; } })();
      if (check?.stamp && !check.same && !args["ignore-stamp"]) {
        const p = check.pathsChanged;
        const named = p && (p.added.length + p.removed.length) > 0
          ? ` Paths added since the stamp: ${p.added.slice(0, 10).join(", ") || "none"}; no longer changed: ${p.removed.slice(0, 10).join(", ") || "none"}.`
          : p ? " The same paths changed, but their content differs." : "";
        print({ uploaded: false, reason: `The working tree changed since \`testingops stamp\` (${check.changed.join(", ")}).${named} The package may not contain the stamped code: run testingops stamp, build again, then upload. If a build tool wrote a file into the repository, add its folder to .gitignore or .git/info/exclude first.`, stamp: check.stamp, current: check.current, pathsChanged: p });
        return 3;
      }
      const token = args["token-stdin"] ? await readStdin() : process.env.TESTINGOPS_UPLOAD_TOKEN;
      print(await uploadBuild({ url: args.url, token, file: args.file }));
      return 0;
    }
    case "upload-attachment": {
      const token = args["token-stdin"] ? await readStdin() : process.env.TESTINGOPS_UPLOAD_TOKEN;
      print(await uploadAttachment({ url: args.url, token, file: args.file }));
      return 0;
    }
    case "request-key": {
      const [, changeSetId, ...caseIds] = args._;
      const local = typeof args.local === "string" ? localAddress(args.local).baseUrl : null;
      print({ requestKey: runRequestKey(changeSetId, caseIds, typeof args.build === "string" ? args.build : null, { local }) });
      return 0;
    }
    case "probe": {
      const url = typeof args.url === "string" ? args.url : arg;
      if (!url) throw new Error("probe needs the local address: testingops probe --url http://localhost:3000");
      const ports = typeof args.ports === "string" ? args.ports.split(",").map((p) => Number(p.trim())) : [];
      print(await probeLocal({ url, ports }));
      return 0;
    }
    case "runs": {
      const root = repoRoot();
      if (sub === "add") {
        print(addRun(root, {
          executionId: arg,
          executionKey: typeof args.key === "string" ? args.key : null,
          changeSetId: typeof args["change-set"] === "string" ? args["change-set"] : null,
          projectId: typeof args.project === "string" ? args.project : null,
          note: typeof args.note === "string" ? args.note : null,
        }));
        return 0;
      }
      const runs = readRuns(root);
      if (sub === "last") { print(runs[0] ?? null); return runs[0] ? 0 : 1; }
      print(runs);
      return 0;
    }
    case "config": {
      const root = repoRoot();
      if (sub === "set") { print(setConfig(root, arg, args._[3] ?? "")); return 0; }
      print(readConfig(root));
      return 0;
    }
    case "wait": {
      const link = typeof args.link === "string" ? args.link : arg;
      if (!link) throw new Error("wait needs the run's live link: testingops wait --link <url from testCreateLiveLink>");
      return waitForRun({ link, onEvent: (e) => process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`) });
    }
    case "tunnel-key": {
      print(createTunnelKey(repoRoot()));
      return 0;
    }
    case "tunnel": {
      // [sahip 08.12, FEAT-0524] IDE'den Local koşumun tüneli. Her olay stdout'a bir JSON satırıdır (IDE durum çubuğunu ondan çizer).
      // Bilet komut satırında değil: --ticket-stdin ya da TESTINGOPS_TUNNEL_TICKET. Süreç tünel kapanınca (koşum bitti) 0 ile çıkar.
      // [sahip 11.12, ölçüt 15] Claude Code: --sealed-stdin --key-id <id>; stdin'de mühürlü bilet (JSON), düz bilet hiç görünmez.
      const { TunnelClient } = await import("./tunnel.mjs");
      if (typeof args.url !== "string") throw new Error("--url is required: the localTunnel.url testExecuteTests returned");
      let ticket;
      if (args["sealed-stdin"]) {
        let sealed;
        try { sealed = JSON.parse(await readStdin()); } catch { throw new Error("--sealed-stdin expects localTunnel.sealedTicket as JSON on stdin"); }
        ticket = openSealedTicketWithKeyFile(repoRoot(), args["key-id"], sealed, args.url);
      } else ticket = args["ticket-stdin"] ? await readStdin() : process.env.TESTINGOPS_TUNNEL_TICKET;
      const client = new TunnelClient({ url: args.url, ticket, ports: args.ports });
      client.on("event", (e) => process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`));
      const stop = () => client.stop("stopped");
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      const { reason } = await client.start();
      return reason === "tunnel_closed" || reason === "replaced" || reason === "stopped" ? 0 : 4;
    }
    case "coverage-pull": {
      const manifest = coverageManifest(await readStdin());
      for (const m of manifest.missing) process.stderr.write(`missing: ${m.caseId}: ${m.reason}\n`);
      if (manifest.runKey === null) {
        print({ status: manifest.status, reason: manifest.reason, downloaded: 0 });
        return 5;
      }
      const root = (() => { try { return repoRoot(); } catch { return process.cwd(); } })();
      const dir = resolve(typeof args.dir === "string" ? args.dir : join(root, ".testingops", "coverage", manifest.runKey.replace(/[^\w.-]/g, "-")));
      const got = manifest.files.length > 0 ? await downloadCoverageFiles(manifest.files, dir) : { files: 0, bytes: 0 };
      const result = { runKey: manifest.runKey, shard: manifest.shard, dir, downloaded: got.files, bytes: got.bytes, missing: manifest.missing };
      if (got.files === 0 || args["no-convert"]) {
        print({ ...result, converted: false });
        return manifest.missing.length > 0 ? 5 : 0;
      }
      const module = resolve(typeof args.module === "string" ? args.module : process.cwd());
      const tool = typeof args.coverageops === "string" ? args.coverageops : "coverageops";
      const convertArgs = coverageConvertArgs({ dir, module, runKey: manifest.runKey, shard: manifest.shard });
      try {
        execFileSync(tool, convertArgs, { stdio: ["ignore", "inherit", "inherit"] });
      } catch (err) {
        const notFound = err && typeof err === "object" && "code" in err && err.code === "ENOENT";
        print({ ...result, converted: false, command: [tool, ...convertArgs], ...(notFound ? { reason: "the CoverOps CLI (coverageops) is not installed on this machine" } : {}) });
        return notFound ? 4 : (typeof err?.status === "number" ? err.status : 1);
      }
      print({ ...result, converted: true, command: [tool, ...convertArgs] });
      return manifest.missing.length > 0 ? 5 : 0;
    }
    case "--version": case "version":
      process.stdout.write(`${VERSION}\n`);
      return 0;
    default:
      process.stdout.write(USAGE);
      return cmd ? 2 : 0;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().then((code) => { process.exitCode = code; }, (err) => {
    process.stderr.write(`testingops: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
