#!/usr/bin/env bun
import { Database } from "bun:sqlite"
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs"
import path from "node:path"

const args = process.argv.slice(2)
const value = (name: string) => {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? undefined : args[index + 1]
}
const help = `用法: bun run migrate:db --from <legacy.db> --to <crewstation.db>

将旧数据库以 SQLite 一致性快照复制到新数据库。旧库不会被修改或删除。\
目标文件已存在时拒绝覆盖。旧客户端可以继续使用旧库，新客户端使用新库。`
if (args.includes("--help") || args.includes("-h")) {
  console.log(help)
  process.exit(0)
}

const from = value("from")
const to = value("to")
if (!from || !to) {
  console.error(help)
  process.exit(2)
}
const source = path.resolve(from)
const target = path.resolve(to)
if (source === target) throw new Error("source and target must differ")
if (!existsSync(source)) throw new Error(`source database not found: ${source}`)
if (existsSync(target)) throw new Error(`target already exists: ${target}`)

mkdirSync(path.dirname(target), { recursive: true })
const temporary = `${target}.migrating-${process.pid}`
rmSync(temporary, { force: true })
const db = new Database(source, { readonly: true })
try {
  db.exec(`VACUUM INTO '${temporary.replaceAll("'", "''")}'`)
} finally {
  db.close()
}
try {
  renameSync(temporary, target)
} catch (error) {
  rmSync(temporary, { force: true })
  throw error
}
console.log(`migrated ${source} -> ${target} (${(statSync(target).size / 1024 / 1024).toFixed(1)} MB)`)
