import { QueryClient } from "@tanstack/react-query"

// "Sign in" and "not found" are answers. A second try gets the same one.
const isAnswer = (error: unknown) => error instanceof Error && "status" in error && (error.status === 401 || error.status === 404)

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15_000, retry: (count, error) => !isAnswer(error) && count < 2 },
    mutations: { retry: false },
  },
})
