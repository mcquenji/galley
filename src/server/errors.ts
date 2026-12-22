/** An error whose message is meant for the person using the app. */
export class UserError extends Error {
  override name = "UserError";
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 413 | 422 | 502 | 503,
    message: string,
  ) {
    super(message);
  }
}
export const notFound = (what = "project") =>
  new UserError(404, `This ${what} doesn't exist, or you don't have access to it.`);
