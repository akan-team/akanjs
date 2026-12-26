# coordinate Abstract
Holds a GeoJSON Point and its altitude, and works out distances and directions.

## Rules
- type is always `Point`.
- coordinates are longitude, then latitude.
- A distance is measured on a sphere of the earth's radius; the 3D one adds the difference in altitude.
- Bounds, center and zoom for a map need at least one coordinate.
