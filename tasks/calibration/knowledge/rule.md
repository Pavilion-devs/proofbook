# House conventions for HTTP services

Every service in this repository follows these two rules. Reviewers reject code that doesn't.

1. **Error envelope.** Every error response has a JSON body of exactly this shape:

   ```json
   { "error": { "code": "not_found", "message": "Bookmark abc not found" } }
   ```

   Use `validation_error` for 400 responses (bad fields or invalid JSON) and `not_found` for 404 responses (missing records and unknown paths). `message` is a short, human-readable sentence.

2. **Request IDs.** Every response, including errors and 204s, carries an `X-Request-Id` header. Its value is a fresh unique string per request, for example `crypto.randomUUID()`. Set it before any early return.
