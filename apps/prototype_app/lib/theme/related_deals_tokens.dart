// Generated from packages/design-tokens/related-deals.json. Do not edit.
// Run: node scripts/generate-related-deals-tokens.mjs

import 'dart:ui' show Color, FontWeight;
import 'package:flutter/animation.dart' show Cubic;

/// Tokens for the cart related-deals merchandising block.
abstract final class RelatedDealsTokens {
  static const double headerHeight = 52;
  static const double thumbSize = 26;
  static const double thumbOverlap = 8;
  static const int thumbMax = 3;
  static const double cardWidth = 118;
  static const double cardWidthWide = 132;
  static const double cardGap = 8;
  static const double cardPadding = 7;
  static const double cardRadius = 10;
  static const double cardImageHeight = 72;
  static const double cardImageRadius = 8;
  static const int cardTitleLines = 2;
  static const double addHeight = 28;
  static const double addRadius = 8;
  static const double lanePaddingX = 12;
  static const double lanePaddingBottom = 12;
  static const double laneHeight = 220;
  static const double blockRadius = 12;
  static const int maxCards = 6;
  static const Color indigo = Color(0xFF4F5BD5);
  static const Color tagBackground = Color(0xFFFAC775);
  static const Color tagText = Color(0xFF633806);
  static const Color success = Color(0xFF1D9E75);
  static const Color sparkle = Color(0xFFEF9F27);
  static const Color blockBackground = Color.fromRGBO(79, 91, 213, 0.06);
  static const Color mediaBackground = Color(0xFFF4F5FB);
  static const Color skeleton = Color(0xFFE7E9F5);
  static const Color muted = Color(0xFF8A8FA8);
  static const Color white = Color(0xFFFFFFFF);
  static const Color border = Color.fromRGBO(0, 0, 0, 0.08);
  static const Color shimmerTint = Color.fromRGBO(127, 119, 221, 0.25);
  static const double headerTitleSize = 13;
  static const double headerSubtitleSize = 11;
  static const double cardTitleSize = 12;
  static const double cardTitleLineHeight = 1.3;
  static const double priceSize = 13;
  static const double mrpSize = 11;
  static const double saveSize = 11;
  static const double relationSize = 11;
  static const double addSize = 12;
  static const double tagSize = 11;
  static const FontWeight titleWeight = FontWeight.w600;
  static const FontWeight priceWeight = FontWeight.w600;
  static const Duration shimmer = Duration(milliseconds: 1100);
  static const Duration shimmerDelay = Duration(milliseconds: 600);
  static const Duration pulse = Duration(milliseconds: 1200);
  static const int pulseCount = 2;
  static const Duration expand = Duration(milliseconds: 250);
  static const Duration thumbFade = Duration(milliseconds: 150);
  static const Duration cardEnter = Duration(milliseconds: 350);
  static const Duration cardEnterDelay = Duration(milliseconds: 200);
  static const Duration cardEnterStagger = Duration(milliseconds: 60);
  static const Duration peek = Duration(milliseconds: 700);
  static const Duration peekDelay = Duration(milliseconds: 1400);
  static const double peekOffset = -24;
  static const Duration collapseFade = Duration(milliseconds: 150);
  static const Duration collapseHeight = Duration(milliseconds: 200);
  static const Duration addConfirm = Duration(milliseconds: 200);
  static const Duration badgeBump = Duration(milliseconds: 400);
  static const Cubic expandCurve = Cubic(0.2, 0.8, 0.2, 1);
}
