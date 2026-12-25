# util Abstract
Holds the util library's root service for batch and the store for shared screen state.

## Rules
- The service and its endpoint are an empty root over the library's parts.
- The store keeps the notification permission and a map's center, zoom and bounds.
- Fitting a map to its points uses the coordinate helper's bounds, center and zoom.
