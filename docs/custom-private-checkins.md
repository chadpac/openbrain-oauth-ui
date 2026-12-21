# Customize your private daily check-in

In **Health & Wellbeing**, choose **Customize check-in** beside **Start check-in**
(or **Edit today's check-in**). Each person has their own private configuration.

- Change the title, introduction, question wording and help text.
- Hide questions, move them up/down, make answers optional/required, or allow notes.
- Add short answers, numbers with units and limits, yes/no, multiple choice,
  ratings, or hours/minutes. Custom ratings use whole numbers within 0–10;
  durations allow up to 24 hours. Choice questions support 2–12 options.
- Under **Reminder and water target**, enable/disable the daily reminder, set its
  time in the household time zone, and change the water target. Existing device
  notification permissions, delivery preferences and quiet hours still apply.
- Open **Preview your check-in** to see the draft without saving any answers.
  Choose **Save customization** to keep changes; Cancel discards the draft.

There can be at most 40 questions, including the original eleven. At least one
must be shown. Original measures keep their answer types, units and rating
scales so existing trends remain meaningful. To use a different measure, hide
the original and add a custom question. **Restore original questions** replaces
the unsaved question list while retaining reminder settings and all saved answers.

Changes apply to **new check-ins**. A check-in already saved today keeps its
original questions when reopened. It will use the new configuration on the next
new day. Earlier records keep the wording, answer types and choices saved with
them, even if a custom question is later removed. Legacy records retain the
original eleven questions. Historical dates remain read-only in Check-in history.

Custom answers and notes appear in **Check-in history**. Existing descriptive
trends continue to use the original measures; custom trend charts are not part
of this version. Blank is different from zero or No. Optional radio answers have
a **Clear answer** button. Duration answers retain the existing hours/minutes
behavior and unchanged legacy decimal precision.

Each answer can also have [multiple private photo attachments](checkin-photos.md):
up to five per question and twenty per check-in, with previews and removal before
saving. Photos stay with the saved question and remain outside general AI context.

## Storage and saving

`20261221040043_customizable_private_checkins.sql` adds owner-only
`health_checkin_forms` and nullable snapshots/answers/request IDs on
`health_checkins`. It does not rewrite existing Health records. RLS requires
the authenticated owner and current household membership. Household admins
cannot inspect another person's configuration or answers. All RPCs use invoker
rights, an empty search path, and explicit authenticated-only execution grants.

`get_private_checkin_editor` reads the owner's current configuration and chosen
date, assembling legacy answers when necessary. `save_private_checkin_form`
validates the schema and optimistic version, then saves form and reminder
preferences atomically without resetting delivery markers.
`save_private_checkin` validates the answers and expected form/record versions,
then atomically saves a form snapshot, private JSON answers and the original
metric entries. Unrelated standalone and extra linked entries are preserved.
New saves use the current local day, with one day of server-side tolerance for
device/household time zone differences.

Existing Recent entries edits/deletion synchronize the corresponding built-in
answer in a saved snapshot and advance the check-in version. This prevents an
older open check-in from silently overwriting those changes. Changes are covered
by the same transaction, including rollback if an insert fails.

The browser verifies the user and pins that session's token to each private RPC.
Account changes abort requests, clear drafts and rendered answers, and ignore
late results. No Health draft is put in browser storage. Requests bypass caching;
Health remains excluded from general AI context and briefs. Preview makes no
writes and uses no model calls.

Stale forms/records show an error and retain the draft. Close and reopen to load
the newer saved version before editing again. An uncertain answer save retains
its request ID: retry the same answers to recover without duplication. If you
want different answers after an uncertain response, close/reopen first to check
what reached the server. No push notification is sent merely by customizing.

## Verification

All records in automated tests are synthetic; no live Health answers are read or
modified. Run with Node and the dependency in `tests/package.json`:

```
node --test tests/checkin-customization.test.cjs
python tests/browser-checkin-customization.py
python tests/browser-checkin-sleep.py
python tests/browser-health-history.py
python tests/browser-trends-duration.py
```

Database tests cover RLS and anonymous denial, schema/answer validation, six
answer types, stale versions, exact retries, atomic rollback, existing-entry
synchronization, and preservation of legacy records and reminder markers.
Browser tests cover builder/preview, restoration/cancel, ordering/visibility,
required answers, settings, saved history, escaping, AI isolation, lost responses,
account changes and 1280px/390px/320px layouts.
