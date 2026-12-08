---
version: alpha
name: Source Bearings
colors:
  primary: "#d7fe03"
  green: "#83af3b"
  ink: "#000000"
  fog: "#f5f5f8"
  paper: "#ffffff"
typography:
  body:
    fontFamily: Urbanist
    fontSize: 16px
    lineHeight: 1.55
  source:
    fontFamily: ui-monospace
    fontSize: 14px
rounded:
  card: 9px
  control: 6px
spacing:
  row: 12px
  panel: 20px
---

## Overview

Source Bearings is a developer workspace for tracing application routes back to
source. The geometric mark uses three stepped contours to suggest different
paths through a repository.

## Colors

White is the page canvas. Black is used for text and the mark. Lime highlights
the primary action and active route. Green and fog give cards and screenshot
panels their own surfaces. Use dark text on both accent colors.

## Typography

Use Urbanist for headings, copy, and controls. Use monospace for route paths,
files, and code. Use large, tight typography on the landing page and compact
headings inside the workspace cards.

## Layout

The landing page splits into two editorial columns. The headline, introduction,
and closing link sit on the right at desktop widths. The center strip contains
three views captured from the bundled workspace. Stack these parts on phones.

In the workspace, keep the route chooser, connections, and source in bordered
cards. Show connections and source together. On phones, move the route options
above the detail cards.

## Elevation & Depth

Use borders and flat colored surfaces. Reserve solid lime for selected or primary
controls and use green tints in panels.

## Components

Use visible button surfaces for actions. A destination button opens its route.
A source line button highlights the cited line in the open source card. Keep
inspector sections visible and center menu chevrons with padding on both sides.
