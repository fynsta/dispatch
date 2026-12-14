import * as v from 'valibot'
import type { Express, NextFunction, Request, Response } from 'express'
import { misfit } from './shared.ts'
import type { Contracts, Served } from '../api/contract.ts'
import type { App } from '../api/routes.ts'

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const

function fitting(schema: v.GenericSchema | undefined, sent: unknown) {
  if (!schema) return sent
  const parsed = v.safeParse(schema, sent)
  if (!parsed.success) throw misfit()
  return parsed.output
}

export function serving<R extends Contracts>(app: Express, routes: R): App<Served<R>> {
  const parsing = (method: (typeof METHODS)[number], path: string) => (req: Request, _: Response, next: NextFunction) => {
    const { body, query } = routes[`${method.toUpperCase()} ${path}`]
    req.body = fitting(body, req.body ?? {})
    // Express 5 has `query` as a getter that parses the URL anew each time.
    Object.defineProperty(req, 'query', { value: fitting(query, req.query) })
    next()
  }
  return Object.fromEntries(METHODS.map((method) => [method, (path: string, ...handlers: unknown[]) => (app[method] as Function)(path, parsing(method, path), ...handlers)])) as App<Served<R>>
}
