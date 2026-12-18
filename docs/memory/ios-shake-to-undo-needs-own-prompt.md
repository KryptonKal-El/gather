# iOS: shake-to-undo never prompts for SwiftUI `@Environment(\.undoManager)` actions

## Problem
Undo actions registered on the environment `UndoManager` (cross off, delete, clear checked)
never produced the system "Undo" prompt when the device was shaken.

## Why
UIKit only shows its shake prompt for the undo manager of the current first responder.
In a SwiftUI list nothing is first responder unless a text field is being edited, so the
shake is dropped.

## Fix
`ListDetailView` owns its `UndoManager` and uses `.shakeToUndo(_:)`. A `UIWindow.motionEnded`
override posts `.deviceDidShake` (skipped while a text input is first responder so
"Undo Typing" still works), and the modifier presents its own alert. It honours
`UIAccessibility.isShakeToUndoEnabled`.

The simulator can trigger this with Device > Shake (Ctrl+Cmd+Z).
