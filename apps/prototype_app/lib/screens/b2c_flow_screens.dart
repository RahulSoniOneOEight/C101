import 'dart:async';

import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../data/experience_api.dart';
import '../domain/models.dart';
import '../domain/order_models.dart';
import '../domain/storefront_ux.dart';
import '../providers/cart_actions.dart';
import '../widgets/cart_feedback.dart';
import '../providers/catalog_providers.dart';
import '../providers/conversation_dock_provider.dart';
import '../providers/orders_providers.dart';
import '../providers/account_providers.dart';
import '../providers/pilot_providers.dart';
import '../widgets/status_views.dart';
import '../widgets/auth_creatives.dart';
import '../widgets/welcome_banner.dart';
import '../widgets/conversation_bell.dart';
import '../widgets/order_progress_timeline.dart';
import 'return_flow_screens.dart';

AgencyColors _c(BuildContext c) =>
    Theme.of(c).extension<AgencyColors>() ?? AgencyColors.light;

/// Customer-facing copy for a failed sign-in email request.
///
/// The API answers 429 for the one-minute cooldown and 502 when the mail
/// provider refuses a message. Never show the DioException body itself.
String authRequestFailure(Object error, {required bool link}) {
  if (error is DioException) {
    final status = error.response?.statusCode;
    if (status == 429) {
      return 'Please wait a minute before requesting another '
          '${link ? 'link' : 'code'}.';
    }
    if (status == 502 || status == 503) {
      return 'We could not send the email right now. Please try again.';
    }
  }
  return 'Could not send the sign-in ${link ? 'link' : 'code'}. '
      'Please try again.';
}

/// Customer-facing copy for a rejected OTP code.
String otpFailure(Object error) {
  if (error is DioException) {
    final status = error.response?.statusCode;
    if (status == 429) return 'Please wait a minute before trying again.';
    if (status == 400 || status == 401) {
      return 'That code is invalid or has expired. Request a new one.';
    }
  }
  return 'Could not verify the code. Please try again.';
}

// ---------------------------------------------------------------------------
// Onboarding
// ---------------------------------------------------------------------------

class OnboardingScreen extends ConsumerWidget {
  const OnboardingScreen({super.key});

  static const List<(IconData, String, String)> _benefits =
      <(IconData, String, String)>[
    (
      Icons.local_shipping_outlined,
      'Delivery to your doorstep',
      'Convenient delivery for home and project needs.',
    ),
    (
      Icons.percent,
      'Better prices for every buyer',
      'Retail deals and exclusive B2B trade pricing.',
    ),
    (
      Icons.receipt_long_outlined,
      'Business buying made easy',
      'GST invoices, eligible credit and flexible payments.',
    ),
  ];

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final colors = _c(context);
    final compact = MediaQuery.sizeOf(context).height < 900;
    final banner = ref.watch(b2cAuthBannerProvider);
    return AuthScaffold(
      headline: 'Better prices for\nhome & business',
      subtitle: 'Retail deals · Trade pricing · GST invoices',
      footer: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          FilledButton(
            onPressed: () => context.go('/login'),
            style: FilledButton.styleFrom(
              backgroundColor: colors.actionPrimaryStrong,
              foregroundColor: colors.contentInverse,
              minimumSize: const Size.fromHeight(52),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(26),
              ),
            ),
            child: const Text('Get Started'),
          ),
          TextButton(
            onPressed: () => context.go('/'),
            style: TextButton.styleFrom(
              foregroundColor: colors.actionPrimaryStrong,
              minimumSize: const Size.fromHeight(44),
            ),
            child: const Text('Browse without signing in'),
          ),
          const _LegalLinks(),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          // The auth card has its own CMS placement so marketing can swap the
          // creative without touching the web sign-in strip. The built-in
          // banner keeps the mock when the placement is empty or unreachable.
          WelcomeBanner(
            banner: banner,
            aspectRatio: compact ? 2.7 : 2.3,
            borderRadius: 24,
            fallback: BrandedBanner(
              showWordmark: true,
              aspectRatio: compact ? 2.7 : 2.3,
            ),
          ),
          const SizedBox(height: AgencySpacing.md),
          Text(
            'Everything you need, delivered to your site.',
            style: TextStyle(
              fontSize: 22,
              height: 1.2,
              fontWeight: FontWeight.w800,
              color: colors.contentPrimary,
            ),
          ),
          const SizedBox(height: AgencySpacing.xs),
          Text(
            'Shop for your home or business — from everyday essentials to '
            'bulk building supplies.',
            style: TextStyle(
              fontSize: 14,
              height: 1.4,
              color: colors.contentSecondary,
            ),
          ),
          const SizedBox(height: AgencySpacing.md),
          for (final b in _benefits)
            AuthBenefit(
              icon: b.$1,
              title: b.$2,
              subtitle: b.$3,
              dense: true,
            ),
        ],
      ),
    );
  }
}

/// Terms and privacy links for the welcome screen.
///
/// The storefront hosts the governed policy pages; the app opens them in the
/// platform browser so the copy stays in one place.
class _LegalLinks extends StatelessWidget {
  const _LegalLinks();

  static final Uri _terms = Uri.parse('https://gobazarbee.com/terms');
  static final Uri _privacy = Uri.parse('https://gobazarbee.com/privacy');

  Future<void> _open(BuildContext context, Uri uri) async {
    final launched = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!launched && context.mounted) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(
          const SnackBar(content: Text('Could not open the link.')),
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = _c(context);
    final labelStyle = Theme.of(context).textTheme.labelSmall?.copyWith(
          fontSize: 12,
          fontWeight: FontWeight.w500,
          color: colors.contentSecondary,
        );
    final style = TextButton.styleFrom(
      foregroundColor: colors.contentSecondary,
      minimumSize: const Size(44, 44),
      padding: const EdgeInsets.symmetric(horizontal: 8),
      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
    );
    return Row(
      mainAxisAlignment: MainAxisAlignment.center,
      children: <Widget>[
        TextButton(
          style: style,
          onPressed: () => _open(context, _terms),
          child: Text('Terms', style: labelStyle),
        ),
        Text('·', style: labelStyle),
        TextButton(
          style: style,
          onPressed: () => _open(context, _privacy),
          child: Text('Privacy', style: labelStyle),
        ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// Login (two-mode: Consumer D2C / B2B Trade)
// ---------------------------------------------------------------------------

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  bool _isB2B = false;
  bool _busy = false;
  String? _emailError;
  final TextEditingController _identifierController = TextEditingController();

  @override
  void dispose() {
    _identifierController.dispose();
    super.dispose();
  }

  /// Email-only sign-in. Phone OTP is retired in favour of email code and magic link.
  ///
  /// Returns null (and shows inline feedback) instead of throwing, so tapping
  /// the button with an empty or malformed address never fails silently.
  String? _validatedIdentifier() {
    final text = _identifierController.text.trim();
    if (text.isEmpty) {
      setState(() => _emailError = 'Enter your email address.');
      return null;
    }
    if (!text.contains('@') || !text.contains('.')) {
      setState(() => _emailError = 'Enter a valid email address.');
      return null;
    }
    setState(() => _emailError = null);
    return text.toLowerCase();
  }

  void _show(String message) {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _requestMagicLink() async {
    final identifier = _validatedIdentifier();
    if (identifier == null) return;
    FocusScope.of(context).unfocus();
    setState(() => _busy = true);
    try {
      final base = kIsWeb ? Uri.base.origin : 'https://app.gobazarbee.com';
      await ref
          .read(experienceApiProvider)
          .requestMagicLink(identifier, redirectBase: base);
      if (mounted) {
        _show(kIsWeb
            ? 'Check your email for a one-time sign-in link.'
            : 'Check your email for a one-time sign-in link. It opens the app.');
      }
    } catch (e) {
      if (mounted) _show(authRequestFailure(e, link: true));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _requestOtp() async {
    final identifier = _validatedIdentifier();
    if (identifier == null) return;
    FocusScope.of(context).unfocus();
    setState(() => _busy = true);
    try {
      await ref.read(pilotOtpProvider.notifier).requestChallenge(identifier);
      if (mounted) context.go('/otp?mode=${_isB2B ? 'b2b' : 'b2c'}');
    } catch (e) {
      if (mounted) _show(authRequestFailure(e, link: false));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = _c(context);
    final banner = _isB2B
        ? ref.watch(b2bAuthBannerProvider).value
        : ref.watch(b2cAuthBannerProvider);
    return AuthScaffold(
      headline: 'Sign in with just\nyour email',
      subtitle: 'No passwords. Shop as a consumer or business',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          WelcomeBanner(
            banner: banner,
            aspectRatio: 1.9,
            borderRadius: 24,
            fallback: const BrandedBanner(
              subtitle: 'Lighting · Décor · Paint · Tools',
            ),
          ),
          const SizedBox(height: AgencySpacing.md),
          Center(
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 10),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(AgencyRadius.md),
                boxShadow: <BoxShadow>[
                  BoxShadow(
                    color: const Color(0xFF1C2260).withValues(alpha: 0.08),
                    blurRadius: 12,
                    offset: const Offset(0, 4),
                  ),
                ],
              ),
              child: Image.asset(
                'assets/branding/bazarbee-logo-light.png',
                height: 42,
                fit: BoxFit.contain,
              ),
            ),
          ),
          const SizedBox(height: AgencySpacing.lg),
          SegmentedButton<bool>(
            segments: const <ButtonSegment<bool>>[
              ButtonSegment(value: false, label: Text('Consumer')),
              ButtonSegment(value: true, label: Text('B2B Trade')),
            ],
            selected: <bool>{_isB2B},
            onSelectionChanged: (s) => setState(() => _isB2B = s.first),
          ),
          const SizedBox(height: AgencySpacing.lg),
          Text(_isB2B ? 'B2B Trade Portal Sign-In' : 'Welcome back',
              style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w600,
                  color: colors.contentPrimary)),
          if (_isB2B) ...<Widget>[
            const SizedBox(height: AgencySpacing.sm),
            Text('Enter your business email to access wholesale pricing.',
                style: TextStyle(fontSize: 13, color: colors.contentSecondary)),
          ],
          const SizedBox(height: AgencySpacing.lg),
          TextField(
            controller: _identifierController,
            onChanged: (_) {
              if (_emailError != null) setState(() => _emailError = null);
            },
            decoration: InputDecoration(
              hintText: 'Email address',
              errorText: _emailError,
              errorMaxLines: 2,
              filled: true,
              fillColor: colors.surfaceInteractive,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(AgencyRadius.md),
                borderSide: BorderSide(color: colors.borderDefault),
              ),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(AgencyRadius.md),
                borderSide: BorderSide(color: colors.borderDefault),
              ),
              focusedBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(AgencyRadius.md),
                borderSide: BorderSide(color: colors.actionPrimary),
              ),
            ),
            keyboardType: TextInputType.emailAddress,
          ),
          const SizedBox(height: AgencySpacing.lg),
          SizedBox(
            width: double.infinity,
            child: FilledButton(
              onPressed: _busy ? null : _requestOtp,
              style: FilledButton.styleFrom(
                backgroundColor: colors.actionPrimary,
                minimumSize: const Size.fromHeight(48),
              ),
              child: Text(_busy ? 'Sending…' : 'Email me a code'),
            ),
          ),
          const SizedBox(height: AgencySpacing.sm),
          TextButton(
            onPressed: _busy ? null : _requestMagicLink,
            child: const Text('Email me a sign-in link instead'),
          ),
          if (_isB2B) ...<Widget>[
            const SizedBox(height: AgencySpacing.md),
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: <Widget>[
                Icon(Icons.lock_outline, size: 14, color: colors.trust),
                const SizedBox(width: AgencySpacing.xs),
                Text(
                    'No lengthy forms or extra details collected during login.',
                    style: TextStyle(
                        fontSize: 11, color: colors.contentSecondary)),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// OTP verification
// ---------------------------------------------------------------------------

class OtpScreen extends ConsumerStatefulWidget {
  const OtpScreen({required this.isB2B, super.key});

  final bool isB2B;

  @override
  ConsumerState<OtpScreen> createState() => _OtpScreenState();
}

class _OtpScreenState extends ConsumerState<OtpScreen> {
  final TextEditingController _codeController = TextEditingController();
  bool _busy = false;
  Timer? _timer;
  int _secondsLeft = 60;

  @override
  void initState() {
    super.initState();
    _beginCountdown();
  }

  @override
  void dispose() {
    _timer?.cancel();
    _codeController.dispose();
    super.dispose();
  }

  void _beginCountdown() {
    _timer?.cancel();
    _secondsLeft = 60;
    _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      if (_secondsLeft <= 1) {
        timer.cancel();
        setState(() => _secondsLeft = 0);
      } else {
        setState(() => _secondsLeft -= 1);
      }
    });
  }

  void _show(String message) {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _verify() async {
    final code = _codeController.text.trim();
    if (code.length != 6) {
      _show('Enter the 6-digit code.');
      return;
    }
    setState(() => _busy = true);
    try {
      await ref.read(pilotOtpProvider.notifier).verify(code);
      if (mounted) context.go(widget.isB2B ? '/b2b' : '/');
    } catch (e) {
      if (mounted) _show(otpFailure(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _resend() async {
    final email = ref.read(pilotOtpProvider)?['identifier'] as String?;
    if (email == null || email.trim().isEmpty) {
      _show('Go back and enter your email again.');
      return;
    }
    setState(() => _busy = true);
    try {
      await ref.read(pilotOtpProvider.notifier).requestChallenge(email);
      _codeController.clear();
      if (mounted) setState(_beginCountdown);
      if (mounted) _show('We sent a new code to $email.');
    } catch (e) {
      if (mounted) _show(authRequestFailure(e, link: false));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = _c(context);
    final challenge = ref.watch(pilotOtpProvider);
    final previewCode = challenge?['preview_code'] as String?;
    final email = (challenge?['identifier'] as String?)?.trim();
    final hasEmail = email != null && email.isNotEmpty;
    final countdown = '${(_secondsLeft ~/ 60).toString().padLeft(2, '0')}:'
        '${(_secondsLeft % 60).toString().padLeft(2, '0')}';

    return Scaffold(
      appBar: AppBar(title: const Text('Check your email')),
      body: ListView(
        padding: const EdgeInsets.all(AgencySpacing.xl),
        children: <Widget>[
          Text(
            hasEmail
                ? 'We sent a 6-digit code to $email.'
                : 'Enter the 6-digit code we emailed you.',
            style: TextStyle(
                fontSize: 14, height: 1.4, color: colors.contentPrimary),
          ),
          if (previewCode != null) ...<Widget>[
            const SizedBox(height: AgencySpacing.xs),
            Text('Staging preview code: $previewCode',
                style: TextStyle(fontSize: 12, color: colors.contentSecondary)),
          ],
          const SizedBox(height: AgencySpacing.xs),
          Text('Didn’t get it? Check your spam folder.',
              style: TextStyle(fontSize: 12, color: colors.contentSecondary)),
          const SizedBox(height: AgencySpacing.lg),
          TextField(
            controller: _codeController,
            textAlign: TextAlign.center,
            keyboardType: TextInputType.number,
            autofillHints: const <String>[AutofillHints.oneTimeCode],
            inputFormatters: <TextInputFormatter>[
              FilteringTextInputFormatter.digitsOnly,
              LengthLimitingTextInputFormatter(6),
            ],
            style: TextStyle(fontSize: 22, letterSpacing: 8),
            decoration: InputDecoration(
              hintText: '6-digit code',
              hintStyle: TextStyle(
                  fontSize: 14,
                  letterSpacing: 0,
                  color: colors.contentSecondary),
              filled: true,
              fillColor: colors.surfaceInteractive,
              contentPadding:
                  const EdgeInsets.symmetric(horizontal: 16, vertical: 18),
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(AgencyRadius.md),
                borderSide: BorderSide(color: colors.borderDefault),
              ),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(AgencyRadius.md),
                borderSide: BorderSide(color: colors.borderDefault),
              ),
              focusedBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(AgencyRadius.md),
                borderSide: BorderSide(color: colors.actionPrimary, width: 1.5),
              ),
            ),
          ),
          const SizedBox(height: AgencySpacing.md),
          SizedBox(
            height: 48,
            child: Center(
              child: _secondsLeft > 0
                  ? Text('You can request another code in $countdown',
                      style: TextStyle(
                          fontSize: 12, color: colors.contentSecondary))
                  : TextButton(
                      onPressed: _busy ? null : _resend,
                      child: const Text('Resend code'),
                    ),
            ),
          ),
          const SizedBox(height: AgencySpacing.lg),
          FilledButton(
            onPressed: _busy ? null : _verify,
            style: FilledButton.styleFrom(
              backgroundColor: colors.actionPrimary,
              minimumSize: const Size.fromHeight(48),
            ),
            child: Text(_busy ? 'Verifying…' : 'Verify'),
          ),
          const SizedBox(height: AgencySpacing.sm),
          TextButton(
            onPressed: _busy ? null : () => context.go('/login'),
            child: const Text('Change email'),
          ),
        ],
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Sign Up
// ---------------------------------------------------------------------------

class SignUpScreen extends StatelessWidget {
  const SignUpScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final colors = _c(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Sign Up')),
      body: ListView(
        padding: const EdgeInsets.all(AgencySpacing.md),
        children: <Widget>[
          _field(context, 'Full name', 'Rahul Sharma'),
          _field(context, 'Mobile number', '+91 98765 43210'),
          _field(context, 'Email (optional)', 'you@example.com'),
          _field(context, 'GSTIN (business, optional)', '27ABCDE1234F1Z5',
              helper: 'Enter a valid 15-digit GSTIN'),
          const SizedBox(height: AgencySpacing.lg),
          FilledButton(
            onPressed: () => context.push('/'),
            style: FilledButton.styleFrom(
              backgroundColor: colors.actionPrimary,
              minimumSize: const Size.fromHeight(48),
            ),
            child: const Text('Create Account'),
          ),
        ],
      ),
    );
  }

  Widget _field(BuildContext context, String label, String hint,
      {String? helper}) {
    final colors = _c(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: AgencySpacing.md),
      child: TextField(
        decoration: InputDecoration(
          labelText: label,
          hintText: hint,
          helperText: helper,
          filled: true,
          fillColor: colors.surfacePage,
          border: OutlineInputBorder(
            borderRadius: BorderRadius.circular(AgencyRadius.md),
            borderSide: BorderSide.none,
          ),
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

class SearchScreen extends ConsumerStatefulWidget {
  const SearchScreen({
    this.initialQuery,
    this.initialMode = StorefrontSearchMode.catalogue,
    super.key,
  });

  final String? initialQuery;
  final StorefrontSearchMode initialMode;

  @override
  ConsumerState<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends ConsumerState<SearchScreen> {
  static const List<String> _recent = <String>[
    'drill bit set',
    'ceramic floor tiles',
    'cpvc pipe 3/4',
  ];
  static const List<String> _popular = <String>[
    'Bathroom',
    'Tiles',
    'Electrical',
    'Agriculture',
    'Pumps',
    'Construction',
  ];

  final TextEditingController _controller = TextEditingController();
  String _query = '';
  late StorefrontSearchMode _mode;

  @override
  void initState() {
    super.initState();
    _mode = widget.initialMode;
    final initial = widget.initialQuery?.trim() ?? '';
    if (initial.isNotEmpty) {
      _controller.text = initial;
      _query = initial;
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _submit(String value) => setState(() => _query = value);

  List<Product> _match(List<Product> products) {
    final q = _query.trim();
    if (q.isEmpty) return const <Product>[];
    if (_mode == StorefrontSearchMode.aiDemo) {
      return demoAiSearch(products, q);
    }
    // Title, brand, variant label and SKU — the SKU match is what makes the
    // whole grouped catalogue searchable.
    return products.where((p) => p.matchesQuery(q)).toList();
  }

  @override
  Widget build(BuildContext context) {
    final colors = _c(context);
    final products = ref.watch(productsProvider).value ?? const <Product>[];
    final results = _match(products);
    final suggestions = products.take(6).toList();

    return Scaffold(
      appBar: AppBar(
        titleSpacing: 0,
        title: PinSearch(
          controller: _controller,
          autofocus: true,
          hintText: _mode == StorefrontSearchMode.aiDemo
              ? 'Describe what you need'
              : 'Search products, brands or SKU',
          onChanged: _submit,
          onSubmitted: _submit,
          onFilterTap: () => context.push('/filter'),
        ),
        actions: const <Widget>[
          ConversationBellButton(audience: ConversationAudience.household),
        ],
      ),
      body: Column(
        children: <Widget>[
          _modeSelector(colors),
          if (_mode == StorefrontSearchMode.aiDemo) _aiDisclosure(colors),
          Expanded(
            child: _query.trim().isEmpty
                ? _idle(context, colors)
                : results.isEmpty
                    ? _noResults(context, colors, suggestions)
                    : _results(context, colors, results),
          ),
        ],
      ),
    );
  }

  Widget _modeSelector(AgencyColors colors) => Padding(
        padding: const EdgeInsets.fromLTRB(AgencySpacing.md, AgencySpacing.sm,
            AgencySpacing.md, AgencySpacing.xs),
        child: SizedBox(
          width: double.infinity,
          child: SegmentedButton<StorefrontSearchMode>(
            segments: const <ButtonSegment<StorefrontSearchMode>>[
              ButtonSegment<StorefrontSearchMode>(
                value: StorefrontSearchMode.catalogue,
                icon: Icon(Icons.search, size: 17),
                label: Text('Catalogue'),
              ),
              ButtonSegment<StorefrontSearchMode>(
                value: StorefrontSearchMode.aiDemo,
                icon: Icon(Icons.auto_awesome, size: 17),
                label: Text('AI demo'),
              ),
            ],
            selected: <StorefrontSearchMode>{_mode},
            onSelectionChanged: (selection) => setState(() {
              _mode = selection.first;
            }),
          ),
        ),
      );

  Widget _aiDisclosure(AgencyColors colors) => Container(
        key: const ValueKey<String>('ai-search-disclosure'),
        margin: const EdgeInsets.fromLTRB(
            AgencySpacing.md, 0, AgencySpacing.md, AgencySpacing.xs),
        padding: const EdgeInsets.all(AgencySpacing.sm),
        decoration: BoxDecoration(
          color: colors.surfaceInteractive,
          borderRadius: BorderRadius.circular(AgencyRadius.md),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Icon(Icons.science_outlined, size: 18, color: colors.actionPrimary),
            const SizedBox(width: AgencySpacing.sm),
            Expanded(
              child: Text(
                'Demo mode - uses reviewed local rules, not external AI. Confirm product suitability before buying.',
                style: TextStyle(
                    fontSize: 10, height: 1.35, color: colors.contentSecondary),
              ),
            ),
          ],
        ),
      );

  Widget _results(
      BuildContext context, AgencyColors colors, List<Product> results) {
    final interpretation = interpretDemoSearch(_query);
    return ListView(
      padding: const EdgeInsets.all(AgencySpacing.md),
      children: <Widget>[
        if (_mode == StorefrontSearchMode.aiDemo) ...<Widget>[
          Container(
            padding: const EdgeInsets.all(AgencySpacing.sm),
            decoration: BoxDecoration(
              color: colors.surfaceRaised,
              borderRadius: BorderRadius.circular(AgencyRadius.md),
              border: Border.all(color: colors.borderDefault),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text('Interpreted as',
                    style: TextStyle(
                        fontSize: 10, color: colors.contentSecondary)),
                Text(interpretation.label,
                    style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                        color: colors.contentPrimary)),
                const SizedBox(height: AgencySpacing.xs),
                Wrap(
                  spacing: 4,
                  runSpacing: 4,
                  children: <Widget>[
                    for (final term in interpretation.terms.take(6))
                      Chip(
                        visualDensity: VisualDensity.compact,
                        label: Text(term, style: const TextStyle(fontSize: 9)),
                      ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: AgencySpacing.sm),
        ],
        Text('${results.length} matching products',
            style: TextStyle(fontSize: 11, color: colors.contentSecondary)),
        const SizedBox(height: AgencySpacing.xs),
        for (final p in results) _productTile(context, colors, p),
      ],
    );
  }

  Widget _idle(BuildContext context, AgencyColors colors) {
    return ListView(
      padding: const EdgeInsets.all(AgencySpacing.md),
      children: <Widget>[
        _sectionTitle(
            context,
            _mode == StorefrontSearchMode.aiDemo
                ? 'Try asking for a project'
                : 'Recent searches'),
        if (_mode == StorefrontSearchMode.catalogue)
          for (final term in _recent)
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Icons.history, size: 18),
              title: Text(term,
                  style: TextStyle(fontSize: 13, color: colors.contentPrimary)),
              trailing: const Icon(Icons.close, size: 16),
              onTap: () {
                _controller.text = term;
                _submit(term);
              },
            )
        else
          _chips(context, demoSearchPrompts),
        const SizedBox(height: AgencySpacing.md),
        _sectionTitle(context, 'Popular categories'),
        _chips(context, _popular),
      ],
    );
  }

  /// Shown when a query yields nothing: suggested searches + a few products so
  /// the screen is never a dead end.
  Widget _noResults(
      BuildContext context, AgencyColors colors, List<Product> suggestions) {
    return ListView(
      padding: const EdgeInsets.all(AgencySpacing.md),
      children: <Widget>[
        Icon(Icons.search_off, color: colors.contentSecondary, size: 32),
        const SizedBox(height: AgencySpacing.sm),
        Center(
          child: Text('No matches for "$_query"',
              style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: colors.contentPrimary)),
        ),
        const SizedBox(height: AgencySpacing.lg),
        _sectionTitle(context, 'Suggested searches'),
        _chips(context, const <String>[
          'Tiles',
          'Drill',
          'Pipe',
          'Paint',
          'LED',
          'Valve',
        ]),
        const SizedBox(height: AgencySpacing.lg),
        _sectionTitle(context, 'Popular products'),
        for (final p in suggestions) _productTile(context, colors, p),
      ],
    );
  }

  Widget _chips(BuildContext context, List<String> labels) {
    return Wrap(
      spacing: AgencySpacing.sm,
      runSpacing: AgencySpacing.sm,
      children: labels
          .map((c) => ActionChip(
                label: Text(c, style: const TextStyle(fontSize: 12)),
                onPressed: () {
                  _controller.text = c;
                  _submit(c);
                },
              ))
          .toList(),
    );
  }

  Widget _productTile(BuildContext context, AgencyColors colors, Product p) {
    final placeholder = Container(
      color: colors.surfacePage,
      child:
          Icon(Icons.image_outlined, size: 20, color: colors.contentSecondary),
    );
    return Column(
      children: <Widget>[
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: ClipRRect(
            borderRadius: BorderRadius.circular(AgencyRadius.sm),
            child: SizedBox(
              width: 44,
              height: 44,
              child: p.thumbnail == null
                  ? placeholder
                  : Image.network(p.thumbnail!,
                      fit: BoxFit.cover,
                      errorBuilder: (_, __, ___) => placeholder),
            ),
          ),
          title: Text(p.title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 13, color: colors.contentPrimary)),
          subtitle: Text(p.brand ?? '',
              style: TextStyle(fontSize: 11, color: colors.contentSecondary)),
          trailing: Text(p.price?.formatted ?? '',
              style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                  color: colors.actionPrimary)),
          onTap: () => context.push('/product/${p.id}'),
        ),
      ],
    );
  }

  Widget _sectionTitle(BuildContext context, String text) {
    final colors = _c(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: AgencySpacing.sm),
      child: Text(text,
          style: TextStyle(
              fontSize: 14,
              fontWeight: FontWeight.w600,
              color: colors.contentPrimary)),
    );
  }
}

// ---------------------------------------------------------------------------
// Filter
// ---------------------------------------------------------------------------

class FilterScreen extends StatefulWidget {
  const FilterScreen({super.key});

  @override
  State<FilterScreen> createState() => _FilterScreenState();
}

class _FilterScreenState extends State<FilterScreen> {
  final Set<String> _selected = <String>{};

  @override
  Widget build(BuildContext context) {
    final colors = _c(context);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Filters'),
        actions: <Widget>[
          if (_selected.isNotEmpty)
            TextButton(
              onPressed: () => setState(_selected.clear),
              child: const Text('Clear'),
            ),
        ],
      ),
      body: Column(
        children: <Widget>[
          Expanded(
            child: ListView(
              padding: const EdgeInsets.all(AgencySpacing.md),
              children: <Widget>[
                _filterSection(context, 'Category', const <String>[
                  'Bathroom & plumbing',
                  'Tiles & plywood',
                  'Electrical',
                  'Agriculture'
                ]),
                _filterSection(context, 'Price range',
                    const <String>['Under ₹500', '₹500 – ₹5,000', '₹5,000+']),
                _filterSection(
                    context, 'Rating', const <String>['4★ and above']),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.all(AgencySpacing.md),
            child: SizedBox(
              width: double.infinity,
              child: FilledButton(
                onPressed: () => context.pop(_selected.toList()),
                style: FilledButton.styleFrom(
                  backgroundColor: colors.actionPrimary,
                  minimumSize: const Size.fromHeight(48),
                ),
                child: const Text('Apply Filters'),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _filterSection(
      BuildContext context, String title, List<String> options) {
    final colors = _c(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: AgencySpacing.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(title,
              style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: colors.contentPrimary)),
          const SizedBox(height: AgencySpacing.sm),
          for (final o in options)
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              controlAffinity: ListTileControlAffinity.leading,
              value: _selected.contains(o),
              onChanged: (v) => setState(() {
                if (v ?? false) {
                  _selected.add(o);
                } else {
                  _selected.remove(o);
                }
              }),
              title: Text(o,
                  style: TextStyle(fontSize: 13, color: colors.contentPrimary)),
            ),
        ],
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// D2C Orders
// ---------------------------------------------------------------------------

AppBar _ordersAppBar(BuildContext context, {PreferredSizeWidget? bottom}) {
  return AppBar(
    title: const Text('My Orders'),
    bottom: bottom,
    actions: <Widget>[
      IconButton(
        tooltip: 'Back to home',
        icon: const Icon(Icons.home_outlined),
        onPressed: () => context.go('/'),
      ),
    ],
  );
}

class D2COrdersScreen extends ConsumerWidget {
  const D2COrdersScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final ordersAsync = ref.watch(apiOrdersProvider);
    final orders = ordersAsync.value;
    if (ordersAsync.isLoading) {
      return Scaffold(
        appBar: _ordersAppBar(context),
        body: const Center(child: CircularProgressIndicator()),
      );
    }
    if (ordersAsync.hasError) {
      return Scaffold(
        appBar: _ordersAppBar(context),
        body: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              const EmptyView(message: 'Orders could not be loaded'),
              TextButton(
                onPressed: () => ref.read(apiOrdersProvider.notifier).refresh(),
                child: const Text('Retry'),
              ),
            ],
          ),
        ),
      );
    }
    if (orders == null || orders.isEmpty) {
      return Scaffold(
        appBar: _ordersAppBar(context),
        body: const EmptyView(message: 'No orders yet'),
      );
    }
    return DefaultTabController(
      length: 4,
      child: Scaffold(
        appBar: _ordersAppBar(
          context,
          bottom: const TabBar(
            isScrollable: false,
            tabs: <Widget>[
              Tab(text: 'All'),
              Tab(text: 'Processing'),
              Tab(text: 'Shipped'),
              Tab(text: 'Delivered'),
            ],
          ),
        ),
        body: TabBarView(
          children: <Widget>[
            _OrderList(orders: orders),
            _OrderList(
                orders: orders
                    .where((o) => o.stage == OrderStage.processing)
                    .toList()),
            _OrderList(
                orders: orders
                    .where((o) => o.stage == OrderStage.shipped)
                    .toList()),
            _OrderList(
                orders: orders
                    .where((o) => o.stage == OrderStage.delivered)
                    .toList()),
          ],
        ),
      ),
    );
  }
}

class _OrderList extends StatelessWidget {
  const _OrderList({required this.orders});

  final List<CustomerOrder> orders;

  @override
  Widget build(BuildContext context) {
    if (orders.isEmpty) {
      return const EmptyView(message: 'No orders in this stage');
    }
    return ListView(
      padding: const EdgeInsets.all(AgencySpacing.md),
      children: <Widget>[
        for (final o in orders)
          PinOrderCard(
            orderRef: o.number.replaceFirst('Order #', ''),
            status: o.stage.label,
            meta:
                '${o.dateLabel} · ${o.itemCount} ${o.itemCount == 1 ? 'item' : 'items'}',
            totalLabel: o.total.formatted,
            tone: switch (o.stage) {
              OrderStage.delivered => PinOrderTone.success,
              OrderStage.shipped => PinOrderTone.neutral,
              OrderStage.processing => PinOrderTone.warning,
              OrderStage.cancelled || OrderStage.returned => PinOrderTone.error,
            },
            actions: <Widget>[
              TextButton(
                onPressed: () => context.push('/orders/${o.id}'),
                child: const Text('Details'),
              ),
              if (o.stage == OrderStage.shipped)
                TextButton(
                  onPressed: () => context.push('/track?order=${o.id}'),
                  child: const Text('Track'),
                ),
            ],
          ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// Track Package (timeline)
// ---------------------------------------------------------------------------

class TrackPackageScreen extends ConsumerWidget {
  const TrackPackageScreen({this.orderId, super.key});

  final String? orderId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final colors = _c(context);
    final orderAsync = ref.watch(apiOrderProvider(orderId ?? ''));
    if (orderAsync.isLoading) {
      return Scaffold(
        appBar: AppBar(title: const Text('Track Package')),
        body: const Center(child: CircularProgressIndicator()),
      );
    }
    if (orderAsync.hasError) {
      return Scaffold(
        appBar: AppBar(title: const Text('Track Package')),
        body: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              const EmptyView(message: 'Tracking could not be loaded'),
              TextButton(
                onPressed: () =>
                    ref.invalidate(apiOrderProvider(orderId ?? '')),
                child: const Text('Retry'),
              ),
            ],
          ),
        ),
      );
    }
    final order = orderAsync.value;
    if (order == null) {
      return Scaffold(
        appBar: AppBar(title: const Text('Track Package')),
        body: const EmptyView(message: 'Order not found'),
      );
    }
    return Scaffold(
      appBar: AppBar(title: const Text('Track Package')),
      body: ListView(
        padding: const EdgeInsets.all(AgencySpacing.md),
        children: <Widget>[
          Container(
            padding: const EdgeInsets.all(AgencySpacing.md),
            decoration: BoxDecoration(
              color: colors.surfaceInteractive,
              borderRadius: BorderRadius.circular(AgencyRadius.lg),
            ),
            child: Row(
              children: <Widget>[
                Icon(Icons.local_shipping_outlined,
                    size: 28, color: colors.actionPrimary),
                const SizedBox(width: AgencySpacing.md),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Text(order.stage.label,
                          style: TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w700,
                              color: colors.contentPrimary)),
                      Text(
                          '${order.number} · ${order.itemCount} ${order.itemCount == 1 ? 'item' : 'items'}',
                          style: TextStyle(
                              fontSize: 11, color: colors.contentSecondary)),
                      Text(_nextUpdate(order),
                          style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w600,
                              color: colors.actionPrimary)),
                    ],
                  ),
                ),
              ],
            ),
          ),
          if (order.shipments.isNotEmpty) ...<Widget>[
            const SizedBox(height: AgencySpacing.sm),
            Row(
              children: <Widget>[
                const Icon(Icons.science_outlined, size: 15),
                const SizedBox(width: 4),
                Text(
                  'Simulated delivery',
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w700,
                    color: colors.feedbackWarning,
                  ),
                ),
                const Spacer(),
                Text(
                  order.shipments.first.trackingNumber,
                  style:
                      TextStyle(fontSize: 10, color: colors.contentSecondary),
                ),
              ],
            ),
          ],
          const SizedBox(height: AgencySpacing.lg),
          Text('Order progress',
              style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                  color: colors.contentPrimary)),
          const SizedBox(height: AgencySpacing.sm),
          OrderProgressTimeline(events: order.timeline),
          const Divider(height: AgencySpacing.lg),
          _whatsappPreference(context, ref),
          const SizedBox(height: AgencySpacing.md),
          Text('Delivering to',
              style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  color: colors.contentPrimary)),
          const SizedBox(height: 2),
          Text(order.addressLabel,
              style: TextStyle(
                  fontSize: 11, height: 1.4, color: colors.contentSecondary)),
        ],
      ),
    );
  }

  String _nextUpdate(CustomerOrder order) {
    for (final event in order.timeline) {
      if (event.active) return '${event.label} · ${event.timeLabel}';
    }
    return order.stage == OrderStage.delivered
        ? 'Delivered successfully'
        : 'Open the app for the latest status';
  }

  Widget _whatsappPreference(BuildContext context, WidgetRef ref) {
    final settings = ref.watch(settingsProvider);
    return SwitchListTile(
      contentPadding: EdgeInsets.zero,
      secondary: const Icon(Icons.chat_outlined),
      value: settings.whatsappOrderUpdates,
      onChanged: (value) => ref
          .read(settingsProvider.notifier)
          .update(settings.copyWith(whatsappOrderUpdates: value)),
      title: const Text('WhatsApp order updates',
          style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
      subtitle: const Text(
        'Not connected yet - no WhatsApp message will be sent',
        style: TextStyle(fontSize: 10),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// D2C Order detail
// ---------------------------------------------------------------------------

AppBar _orderAppBar(BuildContext context, String title) {
  return AppBar(
    title: Text(title),
    actions: <Widget>[
      IconButton(
        tooltip: 'Back to home',
        icon: const Icon(Icons.home_outlined),
        onPressed: () => context.go('/'),
      ),
    ],
  );
}

class OrderDetailScreen extends ConsumerWidget {
  const OrderDetailScreen({required this.orderId, super.key});

  final String orderId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final colors = _c(context);
    final orderAsync = ref.watch(apiOrderProvider(orderId));
    if (orderAsync.isLoading) {
      return Scaffold(
        appBar: _orderAppBar(context, 'Order'),
        body: const Center(child: CircularProgressIndicator()),
      );
    }
    if (orderAsync.hasError) {
      return Scaffold(
        appBar: _orderAppBar(context, 'Order'),
        body: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              const EmptyView(message: 'Order could not be loaded'),
              TextButton(
                onPressed: () => ref.invalidate(apiOrderProvider(orderId)),
                child: const Text('Retry'),
              ),
            ],
          ),
        ),
      );
    }
    final order = orderAsync.value;
    if (order == null) {
      return Scaffold(
        appBar: _orderAppBar(context, 'Order'),
        body: const EmptyView(message: 'Order not found'),
      );
    }

    return Scaffold(
      appBar: _orderAppBar(context, order.number),
      body: ListView(
        padding: const EdgeInsets.all(AgencySpacing.md),
        children: <Widget>[
          Row(
            children: <Widget>[
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text(order.dateLabel,
                        style: TextStyle(
                            fontSize: 12, color: colors.contentSecondary)),
                    const SizedBox(height: 2),
                    Text(order.stage.label,
                        style: TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w700,
                            color: colors.contentPrimary)),
                  ],
                ),
              ),
              if (order.stage == OrderStage.shipped)
                TextButton(
                  onPressed: () => context.push('/track?order=${order.id}'),
                  child: const Text('Track'),
                ),
            ],
          ),
          const SizedBox(height: AgencySpacing.md),
          _section(context, 'Order progress'),
          OrderProgressTimeline(events: order.timeline, compact: true),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              onPressed: () => context.push('/track?order=${order.id}'),
              icon: const Icon(Icons.route_outlined, size: 17),
              label: const Text('View full tracking'),
            ),
          ),
          const SizedBox(height: AgencySpacing.md),
          _section(context, 'Items'),
          for (final line in order.lines) _line(context, line),
          if (order.isPickup && order.pickup != null) ...<Widget>[
            const SizedBox(height: AgencySpacing.md),
            _section(context, 'Pickup'),
            Text(
              order.pickup!.headline,
              style: TextStyle(
                  fontSize: 12, height: 1.4, color: colors.contentSecondary),
            ),
            Text(
              '${order.pickup!.hours} · Pay cash or UPI at pickup',
              style: TextStyle(
                  fontSize: 12, height: 1.4, color: colors.contentSecondary),
            ),
            Text(
              order.pickup!.addressNote,
              style: TextStyle(
                  fontSize: 12, height: 1.4, color: colors.contentSecondary),
            ),
          ],
          if (order.shipments.isNotEmpty) ...<Widget>[
            const SizedBox(height: AgencySpacing.md),
            _section(context, 'Delivery'),
            for (final shipment in order.shipments)
              _shipmentCard(context, shipment),
          ],
          if (order.returns.isNotEmpty) ...<Widget>[
            const SizedBox(height: AgencySpacing.md),
            _section(context, 'Returns'),
            for (final record in order.returns) _returnCard(context, record),
          ],
          const SizedBox(height: AgencySpacing.md),
          _section(context, order.fulfilmentLabel),
          Text(
              order.isPickup && order.pickup != null
                  ? order.pickup!.location
                  : order.addressLabel,
              style: TextStyle(
                  fontSize: 12, height: 1.4, color: colors.contentSecondary)),
          const SizedBox(height: AgencySpacing.md),
          _section(context, 'Payment summary'),
          if (order.subtotal != null)
            _row(context, 'Items total', order.subtotal!.formatted)
          else
            _row(context, 'Items total', order.total.formatted),
          if (order.shipping != null)
            _row(
              context,
              order.isPickup ? 'Pickup' : 'Shipping',
              order.shipping!.amount == 0 ? 'Free' : order.shipping!.formatted,
            ),
          if ((order.discount?.amount ?? 0) > 0)
            _row(context, 'Discount', '-${order.discount!.formatted}'),
          const Divider(),
          _row(context, 'Order total', order.total.formatted, bold: true),
          const SizedBox(height: AgencySpacing.lg),
          if (order.returnEligible)
            PinWorkflowAction(
              label: 'Return / Replace',
              hierarchy: PinWorkflowHierarchy.secondary,
              onPressed: () => _return(context, ref, order),
            ),
        ],
      ),
    );
  }

  Future<void> _return(
      BuildContext context, WidgetRef ref, CustomerOrder order) async {
    await showReturnRequestSheet(context, ref, order);
  }

  Widget _shipmentCard(BuildContext context, Shipment shipment) {
    final colors = _c(context);
    final delivered = shipment.status == 'delivered';
    final exception = const <String>[
      'delivery_failed',
      'damaged',
      'lost',
    ].contains(shipment.status);
    return Container(
      margin: const EdgeInsets.only(bottom: AgencySpacing.sm),
      padding: const EdgeInsets.all(AgencySpacing.sm),
      decoration: BoxDecoration(
        color: colors.surfaceRaised,
        borderRadius: BorderRadius.circular(AgencyRadius.md),
        border: Border.all(color: colors.borderDefault),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              Expanded(
                child: Text(
                  _label(shipment.status),
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: delivered
                        ? colors.actionPrimary
                        : exception
                            ? colors.feedbackError
                            : colors.contentPrimary,
                  ),
                ),
              ),
              Text(
                shipment.trackingNumber,
                style: TextStyle(fontSize: 10, color: colors.contentSecondary),
              ),
            ],
          ),
          Text(
            [
              'Simulated delivery',
              if (shipment.deliveredAt != null)
                'delivered ${_shortDate(shipment.deliveredAt!)}',
              if (shipment.proofRef != null) 'proof captured',
            ].join(' · '),
            style: TextStyle(fontSize: 10, color: colors.contentSecondary),
          ),
          const SizedBox(height: 4),
          for (final line in shipment.lines)
            Text(
              '${line.sku} · delivered ${line.deliveredQty} of ${line.orderedQty}',
              style: TextStyle(fontSize: 11, color: colors.contentSecondary),
            ),
        ],
      ),
    );
  }

  Widget _returnCard(BuildContext context, ReturnSummary record) {
    final colors = _c(context);
    return InkWell(
      onTap: () => context.push('/returns/${record.id}'),
      borderRadius: BorderRadius.circular(AgencyRadius.md),
      child: Container(
        margin: const EdgeInsets.only(bottom: AgencySpacing.sm),
        padding: const EdgeInsets.all(AgencySpacing.sm),
        decoration: BoxDecoration(
          color: colors.surfaceRaised,
          borderRadius: BorderRadius.circular(AgencyRadius.md),
          border: Border.all(color: colors.borderDefault),
        ),
        child: Row(
          children: <Widget>[
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(
                    '${_label(record.status)} · ${_label(record.resolution)}',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: colors.contentPrimary,
                    ),
                  ),
                  Text(
                    '${record.lines.fold<int>(0, (sum, line) => sum + line.quantity)} item(s) · no refund or stock movement in this phase',
                    style: TextStyle(
                      fontSize: 10,
                      color: colors.contentSecondary,
                    ),
                  ),
                ],
              ),
            ),
            Icon(Icons.chevron_right, size: 18, color: colors.contentSecondary),
          ],
        ),
      ),
    );
  }

  String _label(String value) {
    final words = value.replaceAll('_', ' ');
    return words.isEmpty ? value : words[0].toUpperCase() + words.substring(1);
  }

  String _shortDate(DateTime value) =>
      '${value.day}/${value.month}/${value.year}';

  Widget _section(BuildContext context, String title) => Padding(
        padding: const EdgeInsets.only(bottom: AgencySpacing.xs),
        child: Text(title,
            style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: _c(context).contentPrimary)),
      );

  Widget _line(BuildContext context, OrderLine line) {
    final colors = _c(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AgencySpacing.xs),
      child: Row(
        children: <Widget>[
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text('${line.title}  ×${line.quantity}',
                    style:
                        TextStyle(fontSize: 13, color: colors.contentPrimary)),
                if (line.brand != null)
                  Text(line.brand!,
                      style: TextStyle(
                          fontSize: 11, color: colors.contentSecondary)),
                if (line.deliveredQty > 0)
                  Text(
                    'Delivered ${line.deliveredQty} · returnable ${line.returnableQty}',
                    style:
                        TextStyle(fontSize: 10, color: colors.contentSecondary),
                  ),
                if (!line.returnEligible && line.ineligibleReason != null)
                  Text(
                    line.ineligibleReason!.replaceAll('_', ' '),
                    style:
                        TextStyle(fontSize: 10, color: colors.feedbackWarning),
                  ),
              ],
            ),
          ),
          Text(line.lineTotal.formatted,
              style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: colors.contentPrimary)),
        ],
      ),
    );
  }

  Widget _row(BuildContext context, String label, String value,
      {bool bold = false}) {
    final colors = _c(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        children: <Widget>[
          Expanded(
            child: Text(label,
                style: TextStyle(
                    fontSize: bold ? 14 : 12,
                    fontWeight: bold ? FontWeight.w700 : FontWeight.w400,
                    color: colors.contentSecondary)),
          ),
          Text(value,
              style: TextStyle(
                  fontSize: bold ? 15 : 13,
                  fontWeight: bold ? FontWeight.w700 : FontWeight.w600,
                  color: bold ? colors.actionPrimary : colors.contentPrimary)),
        ],
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Wishlist
// ---------------------------------------------------------------------------

class WishlistScreen extends ConsumerWidget {
  const WishlistScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final ids = ref.watch(wishlistProvider);
    final products = ref.watch(productsProvider).value ?? const <Product>[];
    final items = <Product>[
      for (final id in ids) ...products.where((p) => p.id == id),
    ];
    return Scaffold(
      appBar: AppBar(title: const Text('Wishlist')),
      body: items.isEmpty
          ? const EmptyView(message: 'Your wishlist is empty')
          : GridView.builder(
              padding: const EdgeInsets.all(AgencySpacing.md),
              gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: 2,
                mainAxisSpacing: AgencySpacing.sm,
                crossAxisSpacing: AgencySpacing.sm,
                mainAxisExtent: 292,
              ),
              itemCount: items.length,
              itemBuilder: (context, i) => _WishlistTile(product: items[i]),
            ),
    );
  }
}

class _WishlistTile extends ConsumerWidget {
  const _WishlistTile({required this.product});

  final Product product;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final colors = _c(context);
    return Container(
      decoration: BoxDecoration(
        color: colors.surfaceRaised,
        borderRadius: BorderRadius.circular(AgencyRadius.lg),
        border: Border.all(color: colors.borderDefault),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          InkWell(
            onTap: () => context.push('/product/${product.id}'),
            child: Stack(
              children: <Widget>[
                Container(
                  height: 132,
                  width: double.infinity,
                  color: colors.surfacePage,
                  child: product.thumbnail == null
                      ? Icon(Icons.image_outlined,
                          color: colors.contentSecondary)
                      : Image.network(product.thumbnail!,
                          fit: BoxFit.cover,
                          errorBuilder: (_, __, ___) => Icon(
                              Icons.image_outlined,
                              color: colors.contentSecondary)),
                ),
                Positioned(
                  top: 4,
                  right: 4,
                  child: IconButton(
                    tooltip: 'Remove from wishlist',
                    onPressed: () {
                      ref.read(wishlistProvider.notifier).remove(product.id);
                      PinToast.show(context, 'Removed from wishlist',
                          tone: PinToastTone.info);
                    },
                    icon:
                        Icon(Icons.favorite, size: 18, color: colors.promotion),
                  ),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.all(AgencySpacing.sm),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                if (product.brand != null)
                  Text(product.brand!,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                          fontSize: 10, color: colors.contentSecondary)),
                const SizedBox(height: 2),
                InkWell(
                  onTap: () => context.push('/product/${product.id}'),
                  child: SizedBox(
                    height: 34,
                    child: Text(product.title,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                            fontSize: 12,
                            height: 1.3,
                            fontWeight: FontWeight.w600,
                            color: colors.contentPrimary)),
                  ),
                ),
                const SizedBox(height: 4),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: <Widget>[
                    Text(product.price?.formatted ?? '',
                        style: TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w700,
                            color: colors.contentPrimary)),
                    const SizedBox(width: 4),
                    if (product.mrp != null)
                      Flexible(
                        child: Text(product.mrp!.formatted,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                                fontSize: 10,
                                color: colors.contentSecondary,
                                decoration: TextDecoration.lineThrough)),
                      ),
                  ],
                ),
                const SizedBox(height: AgencySpacing.sm),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton(
                    onPressed: () async {
                      final added = await addToCartSafely(
                        ref,
                        offerId: product.cartOfferId,
                        variantId: product.cartVariantId,
                      );
                      if (context.mounted) {
                        added
                            ? showCartAddedToast(context)
                            : showCartErrorToast(context);
                      }
                    },
                    style: FilledButton.styleFrom(
                      backgroundColor: colors.actionPrimary,
                      minimumSize: const Size.fromHeight(32),
                      padding: EdgeInsets.zero,
                    ),
                    child: const Text('Add to Cart',
                        style: TextStyle(fontSize: 11)),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Order confirmed (D2C)
// ---------------------------------------------------------------------------

/// Post-checkout confirmation. Reached after the cart is cleared, so it must
/// not depend on cart state.
class OrderConfirmedScreen extends StatelessWidget {
  const OrderConfirmedScreen({
    this.orderNumber,
    this.totalMinor,
    this.currencyCode = 'INR',
    this.paymentMethod,
    this.pickupPointName,
    this.pickupLocation,
    this.pickupHours,
    super.key,
  });

  /// Buyer-facing order number (BK-…), passed from the completion response.
  final String? orderNumber;

  /// Paid total in minor units, passed from the completion response.
  final int? totalMinor;
  final String currencyCode;

  /// `cod` for seller-collected cash, otherwise the simulated prepaid path.
  final String? paymentMethod;

  /// Pickup point resolved by the API for a pickup order, when it carried one.
  final String? pickupPointName;
  final String? pickupLocation;
  final String? pickupHours;

  /// Pickup confirmation copy built from the API values.
  ///
  /// The location is omitted entirely when the payload carried none, so this
  /// screen never prints a hardcoded city or collection window.
  String get _pickupCopy {
    final point = (pickupPointName ?? '').trim();
    final location = (pickupLocation ?? '').trim();
    final hours = (pickupHours ?? '').trim();
    final details = <String>[
      if (location.isNotEmpty) location,
      if (hours.isNotEmpty) hours,
    ].join(' · ');
    final place = <String>[
      if (point.isNotEmpty) point,
      if (details.isNotEmpty) details,
    ].join(', ');
    return place.isEmpty
        ? 'Pickup confirmed. Pay cash or UPI at the seller. The exact address is shared after confirmation.'
        : 'Pickup confirmed · $place. Pay cash or UPI at the seller. The exact address is shared after confirmation.';
  }

  @override
  Widget build(BuildContext context) {
    final colors = _c(context);
    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(AgencySpacing.lg),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: <Widget>[
              Container(
                width: 88,
                height: 88,
                decoration: BoxDecoration(
                  color: colors.trust.withValues(alpha: 0.12),
                  shape: BoxShape.circle,
                ),
                child: Icon(Icons.check_circle_outline,
                    size: 44, color: colors.trust),
              ),
              const SizedBox(height: AgencySpacing.lg),
              Text('Order Confirmed',
                  style: TextStyle(
                      fontSize: 22,
                      fontWeight: FontWeight.w700,
                      color: colors.contentPrimary)),
              const SizedBox(height: AgencySpacing.sm),
              Text('Order placed successfully',
                  textAlign: TextAlign.center,
                  style:
                      TextStyle(fontSize: 14, color: colors.contentSecondary)),
              if (orderNumber != null) ...[
                const SizedBox(height: AgencySpacing.sm),
                Text(orderNumber!,
                    textAlign: TextAlign.center,
                    style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                        color: colors.contentPrimary)),
              ],
              if (totalMinor != null) ...[
                const SizedBox(height: AgencySpacing.xs),
                Text(
                    Money(amount: totalMinor!, currencyCode: currencyCode)
                        .formatted,
                    textAlign: TextAlign.center,
                    style: TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.w700,
                        color: colors.contentPrimary)),
              ],
              const SizedBox(height: AgencySpacing.xs),
              Text(
                  paymentMethod == 'pickup'
                      ? _pickupCopy
                      : paymentMethod == 'cod'
                          ? 'Cash on delivery · pay the seller when the order arrives'
                          : 'Simulated payment authorized · no real charge',
                  textAlign: TextAlign.center,
                  style:
                      TextStyle(fontSize: 12, color: colors.contentSecondary)),
              const SizedBox(height: AgencySpacing.xl),
              SizedBox(
                width: double.infinity,
                child: FilledButton(
                  onPressed: () => context.go('/orders'),
                  style: FilledButton.styleFrom(
                    backgroundColor: colors.actionPrimary,
                    minimumSize: const Size.fromHeight(48),
                  ),
                  child: const Text('View my orders'),
                ),
              ),
              const SizedBox(height: AgencySpacing.sm),
              SizedBox(
                width: double.infinity,
                child: OutlinedButton(
                  onPressed: () => context.go('/'),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size.fromHeight(48),
                    side: BorderSide(color: colors.borderDefault),
                  ),
                  child: Text('Continue shopping',
                      style: TextStyle(color: colors.actionPrimary)),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
