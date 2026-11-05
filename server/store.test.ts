import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lazyStore, openStore } from './store.ts'

let dir
let file
let db
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'store-'))
  file = join(dir, 'in', 'some.db')
})
afterEach(() => {
  db?.close()
  db = null
  rmSync(dir, { recursive: true, force: true })
})

// A file left at `version` with `sql` in it, as another version of Dispatch would leave it.
function made(version, sql) {
  mkdirSync(join(dir, 'in'), { recursive: true })
  const made = new DatabaseSync(file)
  made.exec(`${sql}; PRAGMA user_version = ${version}`)
  made.close()
}

const names = () => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name)
const rows = (table) => db.prepare(`SELECT * FROM ${table}`).all().map((r) => ({ ...r }))

describe('openStore', () => {
  it('makes a new file with the schema, kept to its owner', () => {
    db = openStore(file, { version: 3, schema: 'CREATE TABLE things (name TEXT)' })
    expect(names()).toEqual(['things'])
    expect(db.prepare('PRAGMA user_version').get().user_version).toBe(3)
    expect(db.prepare('PRAGMA journal_mode').get().journal_mode).toBe('wal')
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    if (process.platform !== 'win32') expect(statSync(join(dir, 'in')).mode & 0o777).toBe(0o700)
  })

  it('brings an older file up a migration at a time, keeping what it holds', () => {
    made(1, "CREATE TABLE things (name TEXT); INSERT INTO things VALUES ('kept')")
    const migrations = { 2: 'ALTER TABLE things ADD COLUMN size INTEGER', 3: (d) => d.exec('UPDATE things SET size = 3') }
    db = openStore(file, { version: 3, schema: 'CREATE TABLE things (name TEXT, size INTEGER)', migrations })
    expect(rows('things')).toEqual([{ name: 'kept', size: 3 }])
    expect(db.prepare('PRAGMA user_version').get().user_version).toBe(3)
  })

  it('leaves a file as it was when a migration fails', () => {
    made(1, "CREATE TABLE things (name TEXT); INSERT INTO things VALUES ('kept')")
    const migrations = { 2: 'ALTER TABLE things ADD COLUMN size INTEGER', 3: 'NOT SQL' }
    expect(() => openStore(file, { version: 3, schema: '', migrations })).toThrow()
    db = new DatabaseSync(file)
    expect(rows('things')).toEqual([{ name: 'kept' }])
    expect(db.prepare('PRAGMA user_version').get().user_version).toBe(1)
  })

  it('never makes a store again that is not rebuildable, from a version it has no way from or a newer one', () => {
    made(1, "CREATE TABLE things (name TEXT); INSERT INTO things VALUES ('kept')")
    expect(() => openStore(file, { version: 3, schema: 'CREATE TABLE things (name TEXT)', migrations: { 3: 'SELECT 1' } })).toThrow('no way from version 1 to 3')
    made(9, 'SELECT 1')
    expect(() => openStore(file, { version: 3, schema: '', newer: 'Saved by a newer Dispatch.' })).toThrow('Saved by a newer Dispatch.')
    db = new DatabaseSync(file)
    expect(rows('things')).toEqual([{ name: 'kept' }])
  })

  it('makes a rebuildable one again, its full-text index too, but for the tables it keeps', () => {
    made(
      2,
      `CREATE TABLE things (name TEXT); INSERT INTO things VALUES ('gone');
       CREATE VIRTUAL TABLE found USING fts5 (name, content = 'things');
       CREATE TABLE waiting (action TEXT); INSERT INTO waiting VALUES ('unsent')`,
    )
    const schema = `CREATE TABLE things (name TEXT, size INTEGER); CREATE VIRTUAL TABLE found USING fts5 (name, content = 'things');
      CREATE TABLE IF NOT EXISTS waiting (action TEXT)`
    db = openStore(file, { version: 5, schema, rebuildable: true, keep: ['waiting'] })
    expect(rows('things')).toEqual([])
    expect(rows('waiting')).toEqual([{ action: 'unsent' }])
    expect(db.prepare('PRAGMA user_version').get().user_version).toBe(5)
    db.close()
    made(7, 'SELECT 1')
    db = openStore(file, { version: 5, schema, rebuildable: true, keep: ['waiting'] })
    expect(rows('waiting')).toEqual([{ action: 'unsent' }])
  })

  it('gives SQL fold() when asked', () => {
    db = openStore(file, { version: 1, schema: '', fold: true })
    expect(db.prepare("SELECT fold('Straße') AS f").get().f).toBe('strasse')
  })
})

describe('lazyStore', () => {
  it('opens once, when first asked, and again after it is closed', () => {
    const opener = vi.fn((name = 'some.db') => openStore(join(dir, name), { version: 1, schema: 'CREATE TABLE things (name TEXT)' }))
    const store = lazyStore(opener)
    expect(opener).not.toHaveBeenCalled()
    db = store.data()
    expect(store.data()).toBe(db)
    expect(opener).toHaveBeenCalledTimes(1)
    store.close()
    db = store.open('other.db')
    expect(opener).toHaveBeenLastCalledWith('other.db')
    store.close()
    db = null
  })

  it('undoes a transaction whole when its work throws', () => {
    const store = lazyStore(() => openStore(file, { version: 1, schema: 'CREATE TABLE things (name TEXT)' }))
    store.inTransaction((d) => d.prepare("INSERT INTO things VALUES ('kept')").run())
    expect(() =>
      store.inTransaction((d) => {
        d.prepare("INSERT INTO things VALUES ('undone')").run()
        throw new Error('no')
      }),
    ).toThrow('no')
    db = store.data()
    expect(rows('things')).toEqual([{ name: 'kept' }])
  })

  it('makes a transaction begun inside another part of it, undone with it', () => {
    const store = lazyStore(() => openStore(file, { version: 1, schema: 'CREATE TABLE things (name TEXT)' }))
    const inner = (name) => store.inTransaction((d) => d.prepare('INSERT INTO things VALUES (?)').run(name))
    expect(() =>
      store.inTransaction(() => {
        inner('undone')
        throw new Error('no')
      }),
    ).toThrow('no')
    store.inTransaction(() => (inner('one'), inner('two')))
    db = store.data()
    expect(rows('things')).toEqual([{ name: 'one' }, { name: 'two' }])
    expect(db.isTransaction).toBe(false)
  })
})
