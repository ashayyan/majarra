# Living characters

A planet keeps its assigned color, silhouette, and earned cosmetics. Its atmosphere, ring and luminous gaze express what the app actually observed. Suhail is the guide in the sky; the Majarra mark is the product identity.

| State | What we observed | What the user sees even without motion |
| --- | --- | --- |
| Idle | No active run or retained engine error | Soft aura, relaxed twin lights |
| Working (thinking) | A run has activity but no more specific observed phase | Cyan aura, dotted ring, scan line |
| Writing | The run emitted a text delta | Segmented gaze and a sparse energy ring |
| Using a tool | The run emitted a tool call | Bracket-shaped gaze and a dense energy ring |
| Waiting for you | An approval request or recovered pending approval | Solid coral ring, separated gaze and approval marker |
| Error | The run ended with an engine error | Alert ring and angled gaze |

These are last-observed run phases, not guesses about the model's internals. Usage events preserve an observed phase. Approval takes priority across concurrent runs, then tool, writing, working, and error. A result ends the run; a new run clears a retained error. Arabic and English state labels are shared by the canvas and rail.
