import type { Application, NextFunction, Request, Response, Router } from 'express'
import { PostHog, setupExpressErrorHandler, setupExpressRequestContext } from '../../entrypoints/index.node'

const posthog = new PostHog('phc_test')

export function setupApp(app: Application): void {
  setupExpressRequestContext(posthog, app)
  setupExpressErrorHandler(posthog, app)
}

export function setupRouter(router: Router): void {
  setupExpressRequestContext(posthog, router)
  setupExpressErrorHandler(posthog, router)
}

// `app.use` has broad overloads, so also check that PostHog's middleware accepts Express's own arguments.
type RequestContextMiddleware = Parameters<Parameters<typeof setupExpressRequestContext>[1]['use']>[0]

export function callMiddleware(
  middleware: RequestContextMiddleware,
  req: Request,
  res: Response,
  next: NextFunction
): void {
  middleware(req, res, next)
}
