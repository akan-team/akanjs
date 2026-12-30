---
"akanjs": patch
---

perf: a page that only waits brings no icon set along

`Loading.Spin` and the table's waiting mark took their icon from `react-icons`. A build keeps the icons that several
pages share in one file, so a page with one `Load.Units` was sent every shared icon of that set for its spinner. Both
now use the drawing that every page already holds; it looks the same.
