import { step, tour } from './types';

const helpStep = step(
  'help-button',
  ['The “?” button', '“?” ಗುಂಡಿ'],
  ['It is at the top of your screen.', 'ಇದು ನಿಮ್ಮ ಪರದೆಯ ಮೇಲ್ಭಾಗದಲ್ಲಿದೆ.'],
  ['It plays this tour again whenever you need it.', 'ಬೇಕಾದಾಗ ಈ ಪರಿಚಯವನ್ನು ಮತ್ತೆ ತೋರಿಸುತ್ತದೆ.'],
  ['The tour starts again. Nothing changes.', 'ಪರಿಚಯ ಮತ್ತೆ ಶುರುವಾಗುತ್ತದೆ. ಏನೂ ಬದಲಾಗುವುದಿಲ್ಲ.'],
);

export const workerTour = tour('worker', ['Pick list', 'ಪಟ್ಟಿ'], [
  step(
    undefined,
    ['Your pick list', 'ನಿಮ್ಮ ಪಟ್ಟಿ'],
    ['The bills open at the counter, as they are written.', 'ಕೌಂಟರ್‌ನಲ್ಲಿ ತೆರೆದಿರುವ ಬಿಲ್‌ಗಳು, ಬರೆಯುತ್ತಿದ್ದಂತೆ.'],
    ['Its lines are grouped by rack, so you walk the shop once.', 'ಸಾಲುಗಳು ರ‍್ಯಾಕ್ ಪ್ರಕಾರ ಗುಂಪು, ಅಂಗಡಿಯಲ್ಲಿ ಒಮ್ಮೆ ಸುತ್ತಿದರೆ ಸಾಕು.'],
    ['Tap Next to see each part.', 'ಪ್ರತಿ ಭಾಗ ನೋಡಲು ಮುಂದೆ ಒತ್ತಿ.'],
  ),
  step(
    'section-tabs',
    ['Pick list · Godown · Deliveries · TV screen', 'ಪಟ್ಟಿ · ಗೋದಾಮು · ಡೆಲಿವರಿ · ಟಿವಿ ಪರದೆ'],
    ['Four tabs: the bills to fetch, the godown job, your home deliveries, and the big screen.', 'ನಾಲ್ಕು ಟ್ಯಾಬ್: ತರಬೇಕಾದ ಬಿಲ್, ಗೋದಾಮಿನ ಕೆಲಸ, ನಿಮ್ಮ ಮನೆ ಡೆಲಿವರಿ, ದೊಡ್ಡ ಪರದೆ.'],
    ['Godown is what the shop asks a godown to send, and what is coming in. The TV screen is large, for the second monitor at the counter.', 'ಗೋದಾಮು: ಅಂಗಡಿ ಕಳುಹಿಸಲು ಕೇಳಿದ್ದು ಮತ್ತು ಬರುತ್ತಿರುವುದು. ಟಿವಿ ಪರದೆ ದೊಡ್ಡದು, ಕೌಂಟರ್‌ನ ಎರಡನೇ ಮಾನಿಟರ್‌ಗೆ.'],
    ['That view opens.', 'ಆ ನೋಟ ತೆರೆಯುತ್ತದೆ.'],
  ),
  step(
    'worker-bills',
    ['Open bills', 'ತೆರೆದ ಬಿಲ್‌ಗಳು'],
    ['One button per open bill: the customer, and how many are fetched.', 'ತೆರೆದ ಪ್ರತಿ ಬಿಲ್‌ಗೆ ಒಂದು ಗುಂಡಿ: ಗ್ರಾಹಕ, ಎಷ್ಟು ತಂದಿದೆ.'],
    ['A bill leaves when it is saved. One you had begun fetching stays, with its number, until you finish.', 'ಉಳಿಸಿದಾಗ ಬಿಲ್ ಇಲ್ಲಿಂದ ಹೋಗುತ್ತದೆ. ನೀವು ತರಲು ಶುರು ಮಾಡಿದ ಬಿಲ್ ಮುಗಿಯುವವರೆಗೆ ಸಂಖ್ಯೆಯೊಂದಿಗೆ ಇರುತ್ತದೆ.'],
    ['That bill opens below.', 'ಆ ಬಿಲ್ ಕೆಳಗೆ ತೆರೆಯುತ್ತದೆ.'],
  ),
  step(
    'worker-bill',
    ['The bill', 'ಬಿಲ್'],
    ['“Being written”, and the customer.', '“ಬರೆಯಲಾಗುತ್ತಿದೆ”, ಮತ್ತು ಗ್ರಾಹಕ.'],
    ['New bills come in by themselves; you never refresh.', 'ಹೊಸ ಬಿಲ್‌ಗಳು ತಾನಾಗಿ ಬರುತ್ತವೆ; ರಿಫ್ರೆಶ್ ಬೇಡ.'],
    ['Nothing: it is the heading.', 'ಏನೂ ಇಲ್ಲ: ಇದು ತಲೆಬರಹ.'],
  ),
  step(
    'worker-count',
    ['Fetched so far', 'ಇದುವರೆಗೆ ತಂದದ್ದು'],
    ['How many lines you have fetched out of all.', 'ಎಲ್ಲಾ ಸಾಲುಗಳಲ್ಲಿ ಎಷ್ಟು ತಂದಿದ್ದೀರಿ.'],
    ['Green when the whole bill is ready.', 'ಇಡೀ ಬಿಲ್ ಸಿದ್ಧವಾದಾಗ ಹಸಿರು.'],
    ['Nothing: it counts by itself.', 'ಏನೂ ಇಲ್ಲ: ತಾನೇ ಎಣಿಸುತ್ತದೆ.'],
  ),
  step(
    'worker-total',
    ['Total', 'ಒಟ್ಟು'],
    ['The bill’s total, rounded as the counter collects it.', 'ಬಿಲ್ ಮೊತ್ತ, ಕೌಂಟರ್ ತೆಗೆದುಕೊಳ್ಳುವಂತೆ ರೌಂಡ್.'],
    ['For when a customer asks how much.', 'ಗ್ರಾಹಕ ಎಷ್ಟು ಎಂದು ಕೇಳಿದಾಗ.'],
    ['Nothing.', 'ಏನೂ ಇಲ್ಲ.'],
  ),
  step(
    'worker-rack',
    ['One rack', 'ಒಂದು ರ‍್ಯಾಕ್'],
    ['📍 the rack, then everything on this bill kept there.', '📍 ರ‍್ಯಾಕ್, ನಂತರ ಈ ಬಿಲ್‌ನಲ್ಲಿ ಅಲ್ಲಿರುವ ಎಲ್ಲ.'],
    ['Handwritten lines show the writing itself, both lines of it when it was written on two.', 'ಕೈಬರಹದ ಸಾಲುಗಳಲ್ಲಿ ಬರಹವೇ ಕಾಣುತ್ತದೆ; ಎರಡು ಸಾಲಿನಲ್ಲಿ ಬರೆದಿದ್ದರೆ ಎರಡೂ.'],
    ['Nothing on the card; tick each line instead.', 'ಕಾರ್ಡ್ ಒತ್ತಿದರೆ ಏನೂ ಇಲ್ಲ; ಪ್ರತಿ ಸಾಲು ಟಿಕ್ ಮಾಡಿ.'],
  ),
  step(
    'worker-fetch',
    ['Fetched', 'ತಂದೆ'],
    ['Tick a line when you have it in hand.', 'ಸಾಮಾನು ಕೈಯಲ್ಲಿ ಬಂದಾಗ ಸಾಲು ಟಿಕ್ ಮಾಡಿ.'],
    ['The tick goes to billing too, so the counter sees it is given.', 'ಟಿಕ್ ಬಿಲ್ಲಿಂಗ್‌ಗೂ ಹೋಗುತ್ತದೆ, ಕೌಂಟರ್‌ಗೆ ಕೊಟ್ಟಿದೆ ಎಂದು ಕಾಣುತ್ತದೆ.'],
    ['It turns ✓ here, and billing’s tick turns on. Tap again to undo.', 'ಇಲ್ಲಿ ✓ ಆಗುತ್ತದೆ, ಬಿಲ್ಲಿಂಗ್‌ನ ಟಿಕ್ ಬರುತ್ತದೆ. ಮತ್ತೆ ಒತ್ತಿದರೆ ತೆಗೆಯುತ್ತದೆ.'],
  ),
  step(
    'worker-select-all',
    ['Select all · Select none', 'ಎಲ್ಲ ಆಯ್ಕೆ · ಯಾವುದೂ ಬೇಡ'],
    ['Ticks or unticks every line on the bill at once.', 'ಬಿಲ್‌ನ ಎಲ್ಲಾ ಸಾಲುಗಳನ್ನು ಒಮ್ಮೆಲೇ ಟಿಕ್ ಅಥವಾ ತೆಗೆಯುತ್ತದೆ.'],
    ['For a bill you packed in one go.', 'ಒಂದೇ ಸಲ ಕಟ್ಟಿದ ಬಿಲ್‌ಗೆ.'],
    ['All lines change, and billing gets every tick.', 'ಎಲ್ಲಾ ಸಾಲು ಬದಲಾಗುತ್ತವೆ, ಬಿಲ್ಲಿಂಗ್‌ಗೆ ಎಲ್ಲಾ ಟಿಕ್ ಹೋಗುತ್ತವೆ.'],
  ),
  helpStep,
]);

export const tvTour = tour('tv', ['TV screen', 'ಟಿವಿ ಪರದೆ'], [
  step(
    undefined,
    ['The TV screen', 'ಟಿವಿ ಪರದೆ'],
    ['A large pick list for the second monitor.', 'ಎರಡನೇ ಮಾನಿಟರ್‌ಗೆ ದೊಡ್ಡ ಪಟ್ಟಿ.'],
    ['It always shows the newest bill, big enough to read from the racks.', 'ಯಾವಾಗಲೂ ಹೊಸ ಬಿಲ್, ರ‍್ಯಾಕ್ ಬಳಿಯಿಂದ ಓದುವಷ್ಟು ದೊಡ್ಡದು.'],
    ['Leave it open; it updates by itself.', 'ತೆರೆದಿಡಿ; ತಾನಾಗಿ ಬದಲಾಗುತ್ತದೆ.'],
  ),
  step(
    'section-tabs',
    ['Back to the pick list', 'ಪಟ್ಟಿಗೆ ಹಿಂತಿರುಗಿ'],
    ['Pick list is where you tick lines.', 'ಪಟ್ಟಿಯಲ್ಲಿ ಸಾಲು ಟಿಕ್ ಮಾಡುತ್ತೀರಿ.'],
    ['The TV only shows; it has no buttons to press by mistake.', 'ಟಿವಿ ತೋರಿಸುತ್ತದೆ ಮಾತ್ರ; ತಪ್ಪಿ ಒತ್ತುವ ಗುಂಡಿಗಳಿಲ್ಲ.'],
    ['The pick list opens.', 'ಪಟ್ಟಿ ತೆರೆಯುತ್ತದೆ.'],
  ),
  step(
    'worker-bill',
    ['The newest bill', 'ಹೊಸ ಬಿಲ್'],
    ['Bill number and customer, in large letters.', 'ಬಿಲ್ ಸಂಖ್ಯೆ ಮತ್ತು ಗ್ರಾಹಕ, ದೊಡ್ಡ ಅಕ್ಷರದಲ್ಲಿ.'],
    ['A new bill replaces it as soon as it is made.', 'ಹೊಸ ಬಿಲ್ ಆದ ತಕ್ಷಣ ಬದಲಾಗುತ್ತದೆ.'],
    ['Nothing.', 'ಏನೂ ಇಲ್ಲ.'],
  ),
  step(
    'worker-count',
    ['Fetched so far', 'ಇದುವರೆಗೆ ತಂದದ್ದು'],
    ['How many lines are ticked on the pick list.', 'ಪಟ್ಟಿಯಲ್ಲಿ ಎಷ್ಟು ಸಾಲು ಟಿಕ್ ಆಗಿವೆ.'],
    ['Follows the workers’ ticks as they happen.', 'ಕೆಲಸಗಾರರ ಟಿಕ್ ಆದಂತೆ ಬದಲಾಗುತ್ತದೆ.'],
    ['Nothing.', 'ಏನೂ ಇಲ್ಲ.'],
  ),
  step(
    'worker-total',
    ['Total', 'ಒಟ್ಟು'],
    ['The bill total, rounded.', 'ಬಿಲ್ ಮೊತ್ತ, ರೌಂಡ್.'],
    ['Customers can read it from the counter.', 'ಗ್ರಾಹಕರು ಕೌಂಟರ್‌ನಿಂದ ಓದಬಹುದು.'],
    ['Nothing.', 'ಏನೂ ಇಲ್ಲ.'],
  ),
  step(
    'worker-rack',
    ['By rack', 'ರ‍್ಯಾಕ್ ಪ್ರಕಾರ'],
    ['The lines, grouped by where they are kept.', 'ಸಾಲುಗಳು, ಇಟ್ಟಿರುವ ಜಾಗದ ಪ್ರಕಾರ ಗುಂಪು.'],
    ['A ✓ appears as each line is fetched.', 'ತಂದಂತೆ ಪ್ರತಿ ಸಾಲಿಗೆ ✓ ಬರುತ್ತದೆ.'],
    ['Nothing.', 'ಏನೂ ಇಲ್ಲ.'],
  ),
  helpStep,
]);

export const godownTour = tour('godown', ['Godown', 'ಗೋದಾಮು'], [
  step(
    undefined,
    ['The godown job', 'ಗೋದಾಮಿನ ಕೆಲಸ'],
    ['What the shop asks the godown to send, and what is coming to it. Any worker can do it; with more than one godown, choose which at the top.', 'ಅಂಗಡಿ ಗೋದಾಮಿನಿಂದ ಕಳುಹಿಸಲು ಕೇಳಿದ್ದು, ಮತ್ತು ಅಲ್ಲಿಗೆ ಬರುತ್ತಿರುವುದು. ಯಾವ ಕೆಲಸಗಾರರೂ ಮಾಡಬಹುದು; ಒಂದಕ್ಕಿಂತ ಹೆಚ್ಚು ಗೋದಾಮು ಇದ್ದರೆ ಮೇಲೆ ಆರಿಸಿ.'],
    ['Requests appear here by themselves, the moment the shop sends them.', 'ಅಂಗಡಿ ಕಳುಹಿಸಿದ ಕ್ಷಣ ಬೇಡಿಕೆಗಳು ಇಲ್ಲಿ ತಾನಾಗಿ ಬರುತ್ತವೆ.'],
    ['Tap Next to see each part.', 'ಪ್ರತಿ ಭಾಗ ನೋಡಲು ಮುಂದೆ ಒತ್ತಿ.'],
  ),
  step(
    'godown-tabs',
    ['To send · Coming in · Stock here', 'ಕಳುಹಿಸಬೇಕು · ಬರುತ್ತಿದೆ · ಇಲ್ಲಿನ ಸ್ಟಾಕ್'],
    ['Three tabs. The number is how many are waiting.', 'ಮೂರು ಟ್ಯಾಬ್. ಸಂಖ್ಯೆ ಎಷ್ಟು ಬಾಕಿ ಎಂದು.'],
    ['To send is the shop’s requests; Coming in is goods sent to this godown.', 'ಕಳುಹಿಸಬೇಕು ಅಂಗಡಿಯ ಬೇಡಿಕೆ; ಬರುತ್ತಿದೆ ಈ ಗೋದಾಮಿಗೆ ಕಳುಹಿಸಿದ ಸಾಮಾನು.'],
    ['That tab opens.', 'ಆ ಟ್ಯಾಬ್ ತೆರೆಯುತ್ತದೆ.'],
  ),
  step(
    'godown-send-card',
    ['A request from the shop', 'ಅಂಗಡಿಯ ಬೇಡಿಕೆ'],
    ['Each item asked, with its rack here.', 'ಕೇಳಿದ ಪ್ರತಿ ಸಾಮಾನು, ಇಲ್ಲಿನ ರ‍್ಯಾಕ್ ಜೊತೆ.'],
    ['Walk the racks in order and load the vehicle.', 'ರ‍್ಯಾಕ್ ಕ್ರಮವಾಗಿ ಸುತ್ತಿ ವಾಹನಕ್ಕೆ ತುಂಬಿಸಿ.'],
    ['Nothing on the card; use its boxes and button.', 'ಕಾರ್ಡ್ ಒತ್ತಿದರೆ ಏನೂ ಇಲ್ಲ; ಡಬ್ಬಿ ಮತ್ತು ಗುಂಡಿ ಬಳಸಿ.'],
  ),
  step(
    'godown-sending',
    ['Sending', 'ಕಳುಹಿಸುವುದು'],
    ['How much you are really sending.', 'ನಿಜವಾಗಿ ಎಷ್ಟು ಕಳುಹಿಸುತ್ತಿದ್ದೀರಿ.'],
    ['It starts at what was asked, or what you have if less.', 'ಕೇಳಿದಷ್ಟು, ಅಥವಾ ಕಡಿಮೆ ಇದ್ದರೆ ಇರುವಷ್ಟು, ಮೊದಲೇ ತುಂಬಿರುತ್ತದೆ.'],
    ['The keyboard opens. Nothing is sent yet.', 'ಕೀಬೋರ್ಡ್ ತೆರೆಯುತ್ತದೆ. ಇನ್ನೂ ಕಳುಹಿಸಿಲ್ಲ.'],
  ),
  step(
    'godown-there',
    ['Carried there: done', 'ಅಲ್ಲಿಗೆ ತಂದಿದ್ದೇನೆ: ಮುಗಿಯಿತು'],
    ['When you carried it there yourself.', 'ನೀವೇ ಅಲ್ಲಿಗೆ ತಂದಿದ್ದರೆ.'],
    ['Nobody has to mark it received.', 'ಬೇರೆ ಯಾರೂ “ಬಂದಿದೆ” ಎಂದು ಗುರುತಿಸಬೇಕಿಲ್ಲ.'],
    ['Both counts change at once and the request is finished.', 'ಎರಡೂ ಎಣಿಕೆ ಒಟ್ಟಿಗೆ ಬದಲಾಗಿ ಬೇಡಿಕೆ ಮುಗಿಯುತ್ತದೆ.'],
  ),
  step(
    'godown-vehicle',
    ['Vehicle and driver', 'ವಾಹನ ಮತ್ತು ಚಾಲಕ'],
    ['Which vehicle takes it, and who drives.', 'ಯಾವ ವಾಹನ, ಯಾರು ಓಡಿಸುತ್ತಾರೆ.'],
    ['The shop’s vehicles are offered as you type.', 'ಟೈಪ್ ಮಾಡಿದಂತೆ ಅಂಗಡಿಯ ವಾಹನಗಳು ಕಾಣುತ್ತವೆ.'],
    ['A list of vehicles opens; any other name can be typed.', 'ವಾಹನಗಳ ಪಟ್ಟಿ ತೆರೆಯುತ್ತದೆ; ಬೇರೆ ಹೆಸರೂ ಟೈಪ್ ಮಾಡಬಹುದು.'],
  ),
  step(
    'godown-send',
    ['Sent, on the way', 'ಕಳುಹಿಸಿದೆ, ದಾರಿಯಲ್ಲಿ'],
    ['Press it when the vehicle leaves.', 'ವಾಹನ ಹೊರಟಾಗ ಒತ್ತಿ.'],
    ['The godown’s stock goes down by what you sent.', 'ನೀವು ಕಳುಹಿಸಿದಷ್ಟು ಗೋದಾಮಿನ ಸ್ಟಾಕ್ ಕಡಿಮೆಯಾಗುತ್ತದೆ.'],
    ['It waits under “On the way” until somebody marks it received.', 'ಯಾರಾದರೂ “ಬಂದಿದೆ” ಎಂದು ಗುರುತಿಸುವವರೆಗೆ “ದಾರಿಯಲ್ಲಿ” ಕೆಳಗೆ ಇರುತ್ತದೆ.'],
  ),
  step(
    'godown-receive',
    ['Mark received', 'ಬಂದಿದೆ ಎಂದು ಗುರುತಿಸಿ'],
    ['In Coming in, for goods sent to this godown.', 'ಬರುತ್ತಿದೆ ಟ್ಯಾಬ್‌ನಲ್ಲಿ, ಈ ಗೋದಾಮಿಗೆ ಕಳುಹಿಸಿದ ಸಾಮಾನಿಗೆ.'],
    ['Type what actually arrived if it is short.', 'ಕಡಿಮೆ ಬಂದಿದ್ದರೆ ನಿಜವಾಗಿ ಬಂದದ್ದನ್ನು ಟೈಪ್ ಮಾಡಿ.'],
    ['The godown’s stock rises by that much, and one line says so.', 'ಅಷ್ಟು ಗೋದಾಮಿನ ಸ್ಟಾಕ್ ಹೆಚ್ಚುತ್ತದೆ, ಒಂದು ಸಾಲು ಹೇಳುತ್ತದೆ.'],
  ),
  step(
    'godown-stock',
    ['Stock here', 'ಇಲ್ಲಿನ ಸ್ಟಾಕ್'],
    ['Everything in this godown, with its rack.', 'ಈ ಗೋದಾಮಿನಲ್ಲಿರುವುದೆಲ್ಲ, ರ‍್ಯಾಕ್ ಜೊತೆ.'],
    ['Search to find one item fast.', 'ಒಂದು ಸಾಮಾನು ಬೇಗ ಹುಡುಕಲು ಹುಡುಕಿ.'],
    ['The keyboard opens. Nothing changes.', 'ಕೀಬೋರ್ಡ್ ತೆರೆಯುತ್ತದೆ. ಏನೂ ಬದಲಾಗುವುದಿಲ್ಲ.'],
  ),
  helpStep,
]);
