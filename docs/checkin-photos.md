# Photos with private check-in answers

In **Health & Wellbeing**, choose **Start check-in** or **Edit today's check-in**.
Under any question, open **Photos**, then use **Choose files** to select several photos, or **Take a
photo** on a phone. Selected pictures appear beside that answer. Use **Remove
photo** to discard a selection, then **Save check-in** to keep the answers and
photos. This works with today's existing saved questions; no question-template
change is required.

Limits: five photos per question, twenty per check-in. Sources can be JPEG or
PNG up to 12 MB and 40 megapixels. The app resizes them to at most 1200 pixels
per side and prepares JPEGs up to 1 MB each. Unsupported formats show a clear
error. Original filenames, EXIF/location metadata and original-resolution files
are not retained by Open Brain. The originals on the device are untouched.

Photos upload only after choosing Save. Closing without saving a local selection
uploads nothing. Failed saves keep the draft so they can be retried. Interrupted
uploads reuse the same photo ID and canonical-content digest; interrupted answer
saves reuse the same request ID and exact answer/photo list. A changed or stale
request cannot silently overwrite the saved check-in.

Open **Check-in history**, choose a date, and use **View saved photo** beside its
answer. Earlier check-ins retain their saved question wording. Removing a photo
from today's check-in and saving immediately revokes app access to it; physical
Storage deletion follows the hourly cleanup job after a short safety grace.
Historical check-ins remain read-only. A photo supplements the answer; a required
text, choice or number answer still needs its normal response.

## Privacy and lifecycle

Health photos remain private to their owner, including within a household with
other administrators. They are not general Inbox/Space capture sources and do
not go to OCR, AI providers, briefs, general chat context or shopping tools.

The `private-checkin-photos` bucket is private with JPEG/size restrictions and a
restrictive policy denying direct anonymous/authenticated object access. The Edge
API verifies the caller via `auth.getUser`, reads photo metadata under the caller's
RLS, and serves authenticated bytes with `Cache-Control: no-store`. No public or
signed image URLs are stored or returned. The browser uses temporary object URLs,
revokes them on close/removal/sign-out, aborts private requests and rejects late
results after an account change. The service worker excludes non-HTTP URLs and
does not intercept the external private-photo API.

Uploads enforce caller/household/date/question/form context, byte and decoded
pixel limits, strict JPEG decoding, and re-encoding without source metadata.
The pinned `jpeg-js@0.4.4` dependency and Supabase SDK are recorded in the
function's Deno lockfile. Original encoded input and source names are not stored.

`health_checkin_photos` contains owner-bound metadata and stable upload IDs, with
column-limited authenticated updates and a validation trigger. The
`save_private_checkin_with_photos` invoker RPC validates every photo, saves answers
through the existing atomic path, and attaches/removes photos in the same database
transaction. It preserves standalone entries and existing trends. Older clients
can still edit text answers without detaching photos.

Pending uploads never count as saved answers. Unsaved uploads expire after 24
hours. A separate hourly cleanup uses the existing Vault scheduler credential,
calls the Storage API to remove expired/removed objects, and then removes their
metadata. It also catches orphan objects from cascading check-in/account deletion.
Attached photos are excluded. Cleanup sends no notifications and does not alter
reminder workers. Failed cleanup is safe to retry.

## Verification

Tests use synthetic files and mocked transports only. No live Health records or
household photographs are read/written for testing, and no notifications or model
calls are triggered.

```
node --test tests/checkin-photos.test.cjs
deno test --config supabase/functions/private-checkin-photos/deno.json tests/checkin-photos-api.test.ts
python tests/browser-checkin-photos.py
```

Database checks cover ownership/roles, limits, stable IDs, atomic attachment
rollback, stale/hidden questions, removal and cleanup. API checks cover real JPEG
encoding/decoding, metadata stripping, malformed/oversized inputs, protected
downloads, upload failure/retry and scheduler authorization. Browser checks cover
multi-selection, camera input, previews, removal, save/reopen/history, cancellation,
interrupted uploads, private requests, account changes and desktop/phone widths.
