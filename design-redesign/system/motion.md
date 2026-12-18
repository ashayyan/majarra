# Motion in the Abyss sky

1. **Environment.** The canvas uses cyan and coral atmosphere over the dark or daylight background token. Quiet, working, and waiting skies differ by their static illumination. Fixed slots mirror in RTL; no orbit clock or moving hitbox.
2. **Character.** Idle aura breathes, working gaze scans, writing lights pulse, and tool energy rings pulse more slowly. Approval beats slowly in coral; an error dips once and settles. CSS moves only decorative layers, never the button, label, or focus ring.
3. **Events.** A recorded room handoff sends a noninteractive comet between the fixed slots in 12 CSS steps. The event lifetime removes the comet; there is no per-step React update.

OS reduced motion, the app's MotionRoot setting, and the sky's Hold control stop sky animation. The static gaze, aura, state text and approval marker still distinguish phases, and a handoff stays visible at the midpoint for its normal lifetime. Keyboard and menu behavior do not depend on motion.
