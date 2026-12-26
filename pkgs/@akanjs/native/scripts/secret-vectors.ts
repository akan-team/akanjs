// The secure-storage plugin's removals on a full disk (android/RemovedSecrets.kt), over a file such as SharedPreferences
// leaves there. native-vectors.ts calls it.

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { javaEnv, resolveJdk, resolveKotlin } from "../packages/cli/src/lib/toolchains.ts";

const SOURCE = resolve(import.meta.dir, "../plugins/secure-storage/android/RemovedSecrets.kt");

const MAIN = `package com.akanjs.plugins.securestorage

import java.io.File
import java.io.IOException
import kotlin.io.path.createTempDirectory
import kotlin.system.exitProcess

private const val TOKEN = "1:q83vEjRWeJASNFZ4+/A="
private const val OTHER = "1:/u3++ry6mHZUMhD+7dw="
private val stored = "<map>\\n    <string name=\\"토큰\\">$TOKEN</string>\\n    <string name=\\"other\\">$OTHER</string>\\n</map>"
private val spoilt = stored.replace(TOKEN, "0".repeat(TOKEN.length))

private class Disk(vararg names: String) {
    private val dir = createTempDirectory("removed").toFile()
    val files = names.map { File(dir, it).apply { writeText(stored) } }
    val removed = RemovedSecrets(File(dir, "secrets.xml"))
}

fun main() {
    var passed = 0
    var failed = 0
    fun check(what: String, got: List<String>, wanted: List<String>) {
        if (got == wanted) passed++ else { println("FAIL removed secrets: $what: $got"); failed++ }
    }
    for (name in listOf("secrets.xml", "secrets.xml.bak")) {
        val disk = Disk(name)
        disk.removed.forget(listOf(TOKEN)) { true }
        check("$name with room", disk.files.map(File::readText), listOf(stored))
        disk.removed.forget(listOf(TOKEN)) { false }
        check("$name without", disk.files.map(File::readText), listOf(spoilt))
    }
    val both = Disk("secrets.xml", "secrets.xml.bak")
    both.removed.forget(listOf(TOKEN)) { false }
    check("both files", both.files.map(File::readText), listOf(spoilt, spoilt))
    val shut = Disk("secrets.xml.bak")
    shut.files[0].setWritable(false)
    val refused = try { shut.removed.forget(listOf(TOKEN)) { false }; "nothing" } catch (e: IOException) { "refused" }
    check("a file that cannot be changed", listOf(refused, shut.files[0].readText()), listOf("refused", stored))
    shut.files[0].setWritable(true)
    shut.removed.forget(emptyList()) { false }
    check("and later can", shut.files.map(File::readText), listOf(spoilt))
    println("kotlin removed secrets: $passed/\${passed + failed}")
    exitProcess(if (failed == 0) 0 else 1)
}
`;

export async function kotlinSecrets(
  run: (cmd: string[], env?: Record<string, string>) => boolean,
  work: string,
): Promise<boolean> {
  const jdk = resolveJdk();
  if (!jdk) return false;
  const env = javaEnv(jdk);
  const { kotlinc, stdlib } = await resolveKotlin({ javaEnv: env });
  const dir = join(work, "secrets");
  mkdirSync(dir, { recursive: true });
  const main = join(dir, "SecretsMain.kt");
  writeFileSync(main, MAIN);
  const jar = join(dir, "secrets.jar");
  const java = join(jdk.home, "bin", "java");
  return (
    run([kotlinc, "-nowarn", SOURCE, main, "-d", jar], env) &&
    run([java, "-cp", `${jar}:${stdlib}`, "com.akanjs.plugins.securestorage.SecretsMainKt"], env)
  );
}
