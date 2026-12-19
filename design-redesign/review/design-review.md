# Review notes

## Baseline

Inspected the old Vite renderer at 1440 x 900 in Arabic, plus its light
theme, onboarding, usage and conversation views. The square star field was
visible through all the chrome, history and text. It competed with tiny type
and rows of similar actions in the rail. A person had to scroll past routines
and conversations to find destinations. The old sky carried the same visual
weight for orbit pixels, background dust, links between bots and new events.

The prototype solved a different problem: it gave the team an identity and
made the user's place visible. It did not solve the production app's dense
navigation. In particular, its indexed cost line made it hard to discover
the run behind a change in spend.

## First production pass

The first Ember screenshots exposed five issues invisible in the unit tests:

1. Warm horizontal bands were still the old pixel horizon. The pasted color
   reference uses a continuous, directional sweep of printed dots.
2. An inherited animation spun the entire face of a thinking bot, not just
   its lights. The bot could appear upside down in both the rail and sky.
3. A receipt below the plot placed the selected evidence beyond the fold.
   On wide screens use a shared reading plane for the day and its context.
4. The first-run guide looked tiny in the available space. A reward toast
   also competed with the introductory action.
5. The mark was legible on the title bar but its large desktop export still
   showed the old pixel grid. Inspect actual exports, not just vector artwork.

Review found two navigation risks as well. A waiting bot can have a newer,
unrelated conversation. An agent filter keyed by name can combine different
bots. Use the authoritative thread and bot identifiers, not display order or
names.

## Reproducing the local fixture

Run `pnpm --filter @majarra/desktop-renderer dev` and use the local address
printed by Vite. Only the dev page without the Electron bridge uses these
sample fixtures. Never use them as evidence of actual account activity.

| Query | Review task |
| --- | --- |
| `?lang=ar` | Home and rail in Arabic; open today's amount and select two dates |
| `?lang=en&bots=full` | Eight bots; check reachable labels and interaction targets |
| `?lang=ar&welcome=meet` | First-run experience, then engine, team and message steps |
| `?lang=en&usage=empty` | Open Usage without ledger history |
| `?lang=ar&demo=approval` | Exercise the simulated approval flow in a chat |
| `?lang=en&demo=fail` | Test recovery and a partial response |

Use Settings for the theme, language and motion preferences. Keyboard and
screen-reader semantics must survive without the sky animation. The renderer
smoke suite uses a built renderer and controlled bridge, not the dev fixture.
