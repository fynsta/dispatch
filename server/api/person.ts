// A person as mail names them, shared by the contracts of mail, calendar and people.
import * as v from 'valibot'

export const Person = v.object({ name: v.optional(v.string()), address: v.optional(v.string()) })
export type Person = v.InferOutput<typeof Person>
