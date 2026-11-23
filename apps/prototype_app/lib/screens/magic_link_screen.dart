import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../providers/pilot_providers.dart';

/// Landing route for an emailed sign-in link.
///
/// The same route serves the web build and the Android app: the Android App
/// Link hands the https URL to this screen, which consumes the one-time token
/// and stores the session like an OTP login.
class MagicLinkScreen extends ConsumerStatefulWidget {
  const MagicLinkScreen({super.key, required this.token});

  final String token;

  @override
  ConsumerState<MagicLinkScreen> createState() => _MagicLinkScreenState();
}

class _MagicLinkScreenState extends ConsumerState<MagicLinkScreen> {
  String? _error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _verify());
  }

  Future<void> _verify() async {
    final token = widget.token.trim();
    if (token.isEmpty) {
      setState(() => _error = 'This sign-in link is missing its token.');
      return;
    }
    try {
      await ref.read(pilotOtpProvider.notifier).verifyMagicLink(token);
      if (mounted) context.go('/');
    } catch (_) {
      if (mounted) {
        setState(() =>
            _error = 'This sign-in link is invalid or has expired. Request a new one.');
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    return Scaffold(
      backgroundColor: colors.surfacePage,
      body: Center(
        child: Padding(
          padding: const EdgeInsets.all(AgencySpacing.xl),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              Icon(
                _error == null
                    ? Icons.mark_email_read_outlined
                    : Icons.link_off_outlined,
                size: 48,
                color: _error == null ? colors.actionPrimary : colors.contentSecondary,
              ),
              const SizedBox(height: AgencySpacing.md),
              Text(
                _error == null ? 'Signing you in…' : 'Link not valid',
                style: TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w600,
                  color: colors.contentPrimary,
                ),
              ),
              const SizedBox(height: AgencySpacing.sm),
              if (_error == null)
                const SizedBox(
                  width: 22,
                  height: 22,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              else ...<Widget>[
                Text(
                  _error!,
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 13, color: colors.contentSecondary),
                ),
                const SizedBox(height: AgencySpacing.lg),
                FilledButton(
                  onPressed: () => context.go('/login'),
                  style: FilledButton.styleFrom(
                    backgroundColor: colors.actionPrimary,
                    minimumSize: const Size.fromHeight(48),
                  ),
                  child: const Text('Back to sign in'),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
