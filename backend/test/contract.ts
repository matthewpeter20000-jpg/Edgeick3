/**
 * Type-level check that the app and the server agree on the JSON between them.
 * `npm run typecheck` in backend/ fails here when they drift apart.
 */
import type * as App from "../../mobile/src/types.js";
import type * as Server from "../src/domain/types.js";
import type { Market } from "../src/domain/markets.js";

const accepts = <T>(_value: T): void => {};

export function contract(run: Server.Run, market: App.Market, input: App.MatchInput): void {
  // What the server sends must be readable by the app.
  accepts<App.Run>(run);
  // What the app sends must be valid for the server.
  accepts<Market>(market);
  accepts<Server.MatchInput>(input);
}
