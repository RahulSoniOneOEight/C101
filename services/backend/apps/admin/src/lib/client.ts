import { createClient, type InferClient } from "@mercurjs/client"
import type { Routes } from '@acme/api/_generated'

declare const __BACKEND_URL__: string

/** Backend origin baked into the bundle; shared with the plain fetch helper below. */
export const backendBaseUrl: string = String(__BACKEND_URL__ ?? "").replace(/\/+$/, "")

export const client: InferClient<Routes> = createClient({
    baseUrl: __BACKEND_URL__,
    fetchOptions: {
        credentials: 'include',
    }
})
