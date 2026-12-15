import { describe, expect, it } from 'vitest'
import { listIdOf, listOf } from './lists.ts'

describe('mailing lists', () => {
  it('reads a list’s ID, name and address', () => {
    const headers = 'From: anna@example.com\r\nList-Id: "Rust users"\r\n <rust-users.lists.Rust-Lang.org>\r\nList-Post: <mailto:rust-users@lists.rust-lang.org?subject=hi>\r\n'
    expect(listOf(headers)).toEqual({ id: 'rust-users.lists.rust-lang.org', name: 'Rust users', post: 'rust-users@lists.rust-lang.org' })
  })

  it('decodes a name written in encoded words', () => {
    expect(listOf('List-Id: =?utf-8?q?Verein_M=C3=BCnchen?= <verein.example.org>\r\n')?.name).toBe('Verein München')
  })

  it('names a list by its ID where it gives no name', () => {
    expect(listOf('List-Id: <news.example.com>\r\nList-Post: NO (posting not allowed on this list)\r\n')).toEqual({ id: 'news.example.com', name: 'news.example.com' })
    expect(listIdOf('List-ID: announce.example.com\r\n')).toBe('announce.example.com')
  })

  it('names a list by its sender’s domain where its name and ID are machine-made', () => {
    const headers = 'From: Sebastian <info@angelshop.example>\r\nList-Id: 2e903af543342b2656fefb3e8mc list <2e903af543342b2656fefb3e8.c4e02fb22a.list-id.mcsv.net>\r\n'
    expect(listOf(headers)).toEqual({ id: '2e903af543342b2656fefb3e8.c4e02fb22a.list-id.mcsv.net', name: 'angelshop.example' })
    expect(listOf('From: info@angelshop.example\r\nList-Id: a1b2c3d4e5f6a7b8c9d0 <news.example.com>\r\n')?.name).toBe('news.example.com')
  })

  it('takes the identifier from the last <> of the value', () => {
    expect(listOf('List-Id: "Dev <news>" <dev.news.example.org>\r\n')).toEqual({ id: 'dev.news.example.org', name: 'Dev <news>' })
    expect(listOf('List-Id: <>\r\n')).toBeNull()
  })

  it('finds none in mail that came through no list', () => {
    expect(listOf('From: anna@example.com\r\nList-Unsubscribe: <mailto:u@example.com>\r\n')).toBeNull()
    expect(listIdOf('')).toBeNull()
  })
})
