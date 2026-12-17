# Everything Life could do through Siri, besides Ask Life

Explanation: an inventory of what a deep Siri integration could give the owner, what Siri would show, and what each part
needs. It extends [the plan](2026-12-17-siri-apple-intelligence.md), which covers Ask Life, the Developer Preview, where
Siri AI works and what Apple sees. Researched on 17 Dec 2026 against Apple's documentation and the iOS 27.3 SDK. Nothing
here is built or tested on a device. Which Life feature fits which Apple piece is our own design, not Apple's.

```
"Siri, show me Marta in Life."

  ┌──────────────────────────────────────┐
  │ (photo)  Marta Example               │
  │          Architect, the kitchen job  │
  │                                      │
  │ Last talked   Tuesday, by phone      │
  │ You owe her   the signed plan        │      a tap on the card opens her page in Life
  │ She owes you  two quotes             │
  └──────────────────────────────────────┘

"Tell Life to ask me about the plan again on Friday."

  Life will keep: "ask me about the plan again on Friday"      [Cancel]  [Confirm]
```

## The short version

Four things are worth having, and they cover most of the list:

1. **Life's own cards inside Siri**: a person, a matter, the day, what is waiting. Siri can draw them in Life's design,
   with working buttons.
2. **One "Tell Life" action** for everything that changes something: instructions, alerts, corrections, things to
   remember, work to hand over. Siri repeats the exact words, the owner confirms, Life does the rest.
3. **Long work on the Lock Screen**: a Live Activity while an agent works. In the preview it also lets the owner say
   "tell it to check the price too" without naming Life.
4. **Notifications Siri can read aloud and act on**, in AirPods or the car.

Siri cannot start a conversation with the owner. I found no public way for an app to make it speak first. Notifications,
alarms, Live Activities and widgets are the ways Life can reach out.

In the tables, **now** works on any build. **Preview** needs the Siri AI Developer Preview, so the owner's own builds
until Apple's spring opening. Effort is small, medium or large, as in the plan.

## Life's pages drawn inside Siri

A [card snippet](https://developer.apple.com/documentation/appintents/presenting-an-entity-as-a-card-snippet) (27.3) is a
SwiftUI view Life writes for one kind of thing. Siri shows it in its answers and its conversation history.

- It can hold buttons and switches. A tap runs one of Life's actions and draws the card again.
- A tap elsewhere can open the exact page in Life.
- It has a full size and a [compact one](https://developer.apple.com/documentation/appintents/cardsnippetfamily/compact) for places like Apple Watch.
- It is drawn ahead of time. It can't scroll through live data, load a picture later or update on its own, so it shows
  the moment it was made. Photos must be ready beforehand.

| Say | Siri shows | Buttons worth having | When | Effort |
| --- | --- | --- | --- | --- |
| "Show me Marta in Life" | Person: photo, who they are, last contact, what each owes the other | Open | Preview | Medium |
| "Where is the kitchen job?" | Matter: state, next step, who holds it, deadline | Open, Later, Done | Preview | Medium |
| "What's my day in Life?" | Day: appointments, to-dos, the plan | Open | Preview | Medium |
| "What's waiting on me?" | Waiting: count and the first few titles | Open each | Now as speech, preview as a card | Small |
| "What are my agents doing?" | Work: who is on what, since when, what it waits for | Open | Preview | Medium |
| "How did the move unfold?" | Timeline: Life's dated steps | Open | Preview | Medium |
| "What did I tell Life to do?" | Instructions in force, with their end dates | Open | Preview | Small |
| "When is the dentist?" | Appointment Life added, and why | Open, Remove | Preview | Small |
| "Show the garage project" | Project or area: its summary and open matters | Open | Preview | Medium |
| "Which to-dos are open?" | To-do items | Done | Preview | Small, but Reminders already does it when it is the to-do list |
| "Is the pendant recording?" | Pendant: recording state, battery, last sync | Pause, Resume | Now as speech, preview as a card | Small |

Any other page follows the same pattern. The test for each one is whether it answers a question at a glance. Life already
draws most of these pages (`apps/ios/LifeUI/`, `apps/ios/Life/Blocks/`), but the views would need fixed-size, preloaded
versions.

A button is safer than speech here. The owner taps it, and Life sets its values when it draws the card, so Siri's model
writes none of them.

### Finding the right person or matter

Siri looks up a thing by name in one of two ways, according to the guidance in Xcode 27.3 (see Sources):

- **The phone's Spotlight index.** Works for large sets and even when Life isn't named, but copies names and text out of
  Life. The plan explains the deletion problem this creates.
- **Asking the app for its list.** For small sets that can't be indexed. Siri asks the app only when the person names
  it. Nothing goes in the index.

The second way removes the plan's main objection. Start with it for close people, projects and open matters. The whole
list still passes to Siri on each lookup, so it should hold names and one telling line, nothing more. It also has to load
quickly: the phone should keep it ready instead of asking the Mac.

An App Shortcut can also hold a name from a fixed list today, as in "Show Marta in Life", and return a view. Siri AI
["might not display"](https://developer.apple.com/documentation/appintents/displaying-static-and-interactive-snippets) that view.

## Telling Life something

| Say "Tell Life…" | What Life does with it |
| --- | --- |
| "…no calls before ten this week" | Keeps an instruction, with its end |
| "…alert me the moment the landlord writes" | Sets an exact alert |
| "…the plumber is paid" | Closes the matter or the to-do |
| "…Marta moved to Lyon" | Corrects a fact, or offers the change to her page |
| "…remember the spare key is with the neighbour" | Saves the words to memory |
| "…to find three quotes for the roof" | Hands the work to an agent |
| "…the kitchen can wait until March" | Puts the matter off |
| "…to draft a reply to Marta saying yes" | Makes a card with the draft, to be sent from Life |

These should not be eight Siri actions. Life already decides what the owner's words mean, so one action can carry them
all, and Siri's 40-action limit and its choice between similar actions stop mattering.

The difficulty is whose words they are. Siri's model fills in the text, and it may have just read a web page or a stranger's
message. Apple warns app makers about [exactly this attack](https://developer.apple.com/videos/play/wwdc2026/347/). So:

- Life's own code asks for confirmation each time and shows the exact words it will keep.
- The phone must be unlocked.
- The exchange appears in Life's thread, marked as coming through Siri.
- Such a turn can't send, answer a card's outgoing option, delete from memory or change settings.

This works now as an App Shortcut, where Siri asks for the words in a second turn. In the preview it is one sentence.
Effort: medium, mostly on the Mac to limit the turn's power.

Siri could also act on what is in front of the owner. On a matter's page: "Tell Life this can wait". The app
[marks what each page and row shows](https://developer.apple.com/documentation/appintents/providing-contextual-cues-to-apple-intelligence-and-siri), and
Life already accepts words about one matter (`ask_life` with `matter`). Preview, small once a matter card exists.

## Long work

Long work belongs on the Mac, where the agents run. Siri starts it, returns at once and says where the result will arrive.
Apple's [long-running intents](https://developer.apple.com/documentation/appintents/longrunningintent) keep the phone's
own code alive, which does not help when the Mac does the work.

| Moment | What it could be | When | Effort |
| --- | --- | --- | --- |
| Start | "Tell Life to find three quotes for the roof" | Now | With "Tell Life" |
| Follow | A [Live Activity](https://developer.apple.com/documentation/activitykit/displaying-live-data-with-live-activities): the current step, what it waits for, Stop. Lock Screen, Dynamic Island, Apple Watch, CarPlay and the Mac's menu bar | Now | Large |
| Ask | "How is the roof going?" answered with the work card | Preview | Medium |
| Steer | "Tell it to skip the first one", [without naming Life while its Live Activity runs](https://developer.apple.com/documentation/appintents/siri-ai-developer-preview) | Preview | Small after the two above |
| Finish | A notification with the result, opening it in the thread | Now | Small |

A Live Activity lasts [eight hours at most and holds 4 KB](https://developer.apple.com/documentation/activitykit/displaying-live-data-with-live-activities).
It suits one job of minutes or hours, not a matter that runs for weeks. Its updates are pushes. Life's pushes carry only
ids today, and whether a Live Activity can work that way is the first thing to check: if it can't, its words would
pass through Apple. The [plan for Ask Life's long work](../../plan/2026-12-17-ask-life-native-continuity.md) has to come
first, since it decides what "working", "waiting" and "stopped" mean.

## Being notified

| What | What the owner gets | When | Effort |
| --- | --- | --- | --- |
| Siri reads it aloud | With the phone locked and AirPods in, Siri [announces time-sensitive notifications](https://support.apple.com/en-us/102536). Life already marks urgent cards that way | Now, once turned on in Settings | None. Check what is read aloud |
| Siri knows what it was about | A notification [names the matter or person behind it](https://developer.apple.com/documentation/usernotifications/unmutablenotificationcontent/appentityidentifiers), so "open it" or "later" has something to act on | iOS 27. Probably preview for Life's own kinds of things | Small after the cards |
| An alarm | "Wake me if the flight changes": a real [alarm](https://developer.apple.com/documentation/alarmkit) for the few things that justify one. Apple documents it for set times and countdowns, so a surprise event needs a test | Now | Medium |
| Ask before interrupting | "Anything new from Life?" reads what came since the last time | Now | Small |
| Widget or Lock Screen | What is waiting, or the next step, always visible | Now | Medium |

Reading aloud is also a privacy matter. An announced draft is heard by whoever is near a speaker or a car. The
announcement should name the card and leave its text on the screen.

## Finding, sharing and moving things

| Idea | Example | When | Effort | Verdict |
| --- | --- | --- | --- | --- |
| Search Life | "Search Life for the boiler warranty" opens Life's search with the words filled in | Now | Small | Yes |
| Open a page | "Open the kitchen job in Life" | Preview by any name, now from a fixed list | Small | Yes |
| Life in Spotlight | Typing a name on the phone finds the Life page | Now | Large | Later, after the deletion rule |
| Give a Life thing to another app | "Send Marta's address from Life to Sam", "directions to the restaurant from Tuesday" | Preview | Medium | No for now: it moves private facts out with only Siri's confirmation |
| Give another app's thing to Life | "Add this email to the kitchen job" | Preview | Medium | Try later. The content is evidence, never an instruction |
| Photograph something | Point the camera at a letter and get [the matching matter](https://developer.apple.com/documentation/visualintelligence) | Now | Large | Not now |
| Play a voice note or recording | "Play what Marta said about the plan" | Preview | Medium | Not now: it plays other people's voices aloud |

## Without speaking

Building an action for Siri also puts it in these places, with no Siri AI and no region limit:

- **Action button and Control Center**: Talk to Life, Tell Life, pause the pendant.
- **Automations**: Shortcuts can [run an action at a time, a place, or when an app opens](https://support.apple.com/en-ca/guide/shortcuts/apd932ff833f/ios).
  Arriving at the office could show the day. Only reading actions should run without a confirmation.
- **Shortcuts with other apps**: the day from Life, then lights, music and a route.
- **Suggestions**: iOS can offer an action the owner often takes at that time.
- **Focus**: a work Focus could choose which of Life's notifications get through.
- **Apple Watch**: the same App Shortcuts. The Siri AI actions [don't exist there](https://developer.apple.com/documentation/appintents/toolintent).
- **CarPlay and AirPods**: the spoken half only, so every answer must make sense without its card.
- **Mac**: Life.app could offer the same actions, and Siri AI works there in the EU too.

## Routines that combine several

In the preview, an [app skill](https://developer.apple.com/documentation/appintents/orchestrating-complex-actions-with-app-skills)
teaches Siri to chain Life's actions. These are the ones that seem useful:

- **Before a meeting**: the appointment, the person's card, what each owes the other, the last open question.
- **Morning**: the day, then what is waiting.
- **After a call**: "Tell Life what we agreed", then the matter's card with its new next step.
- **Leaving home**: the day's places and what to bring.

Life's agent can already do each of these from one Ask Life question, with better knowledge. A skill is worth it only if
Siri proves faster. Try it last.

## What to leave out

| Idea | Why |
| --- | --- |
| Sending a message or a mail by voice | Life sends only the exact draft shown, on the owner's answer. A spoken "yes" doesn't prove which draft was seen |
| A Send button on a Siri card | It would be a real tap, as on Life's notification. But the card is a picture of an earlier moment and may outlive the draft. Reconsider after testing |
| Deleting from memory | It needs a preview and a second step |
| Payments, pay codes, raw messages, places visited | Private records with nobody choosing what to show. Ask Life answers the question instead |
| Settings, paired apps, model choice | Rare, and risky when misheard |
| Life as the app for Messages, Notes, Calendar or Reminders requests | Siri already does these with the owner's own apps. Life's copies would compete |
| Making Siri speak first, or a card that updates live | Apple offers no way that I found |

## Order to try

1. **Now, any build**: Ask Life, What's waiting, Talk to Life, as the plan says. Add Search Life and "Tell Life" with its
   confirmation. Check what Siri reads aloud from today's notifications.
2. **On the owner's phone, preview**: the person, matter and day cards, found without an index. This is the quickest way to
   learn whether deep Siri feels good.
3. **After Ask Life's long work is settled**: the Live Activity, then steering by voice.
4. **After that**: "this" on a page, notifications that know their matter, the Mac.

One thing must be tested before step 2 is more than a trial. The moment Life adds its first Siri AI action, its App
Shortcuts [stop working in Siri](https://developer.apple.com/documentation/appintents/bringing-custom-actions-and-content-to-siri),
so every phrase from step 1 needs a Siri AI version at the same time.

"Tell Life" needs the owner's decision, because the plan recommends that Siri only read. Recommended: yes, for the exact
words confirmed on an unlocked phone, with the limits above.

## Sources

Apple pages are linked where they are used and were read on 17 Dec 2026. How Siri finds things by name, the 40-action
limit and the fixed-list rule for App Shortcut phrases come from the guidance inside Xcode 27.3
(`IDEIntelligenceChat.framework/Versions/A/Resources/`: `siri-app-integration-ref-tool-intents.md.packaged` and
`app-intents-specialist-ref-app-shortcut-phrases.md.packaged`).
