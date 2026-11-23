import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

/// Public account-deletion instructions.
///
/// Google Play requires a web URL that explains how to delete an account. The
/// deletion itself runs in the app (Profile -> Delete my account); this page is
/// the public, no-install explanation.
class DeleteAccountInfoScreen extends StatelessWidget {
  const DeleteAccountInfoScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    return Scaffold(
      backgroundColor: colors.surfacePage,
      appBar: AppBar(title: const Text('Delete your account')),
      body: ListView(
        padding: const EdgeInsets.all(AgencySpacing.xl),
        children: <Widget>[
          Text(
            'BazarBee account deletion',
            style: TextStyle(
              fontSize: 20,
              fontWeight: FontWeight.w700,
              color: colors.contentPrimary,
            ),
          ),
          const SizedBox(height: AgencySpacing.md),
          Text(
            'You can delete your BazarBee account from the app or the web app:',
            style: TextStyle(fontSize: 14, color: colors.contentSecondary),
          ),
          const SizedBox(height: AgencySpacing.md),
          _step(colors, '1', 'Sign in with your email (code or sign-in link).'),
          _step(colors, '2', 'Open Account, then Profile.'),
          _step(colors, '3',
              'Tap "Delete my account" and type DELETE to confirm.'),
          const SizedBox(height: AgencySpacing.lg),
          Text(
            'What is deleted: your profile, saved addresses, payment methods, '
            'wishlist, push tokens and sign-in access. You are signed out '
            'immediately.',
            style: TextStyle(
                fontSize: 13, height: 1.5, color: colors.contentSecondary),
          ),
          const SizedBox(height: AgencySpacing.sm),
          Text(
            'What is kept: order and payment records required by tax and '
            'accounting law. They are no longer linked to a usable account.',
            style: TextStyle(
                fontSize: 13, height: 1.5, color: colors.contentSecondary),
          ),
          const SizedBox(height: AgencySpacing.xl),
          FilledButton(
            onPressed: () => context.go('/login'),
            style: FilledButton.styleFrom(
              backgroundColor: colors.actionPrimary,
              minimumSize: const Size.fromHeight(48),
            ),
            child: const Text('Sign in to delete'),
          ),
          const SizedBox(height: AgencySpacing.md),
          Text(
            'Cannot sign in? Email support@gobazarbee.com from the address you '
            'used and we will delete the account for you.',
            style: TextStyle(fontSize: 12, color: colors.contentSecondary),
          ),
        ],
      ),
    );
  }

  Widget _step(AgencyColors colors, String number, String text) {
    return Padding(
      padding: const EdgeInsets.only(bottom: AgencySpacing.sm),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          CircleAvatar(
            radius: 11,
            backgroundColor: colors.surfaceInteractive,
            child: Text(number,
                style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w700,
                    color: colors.actionPrimary)),
          ),
          const SizedBox(width: AgencySpacing.sm),
          Expanded(
            child: Text(text,
                style: TextStyle(fontSize: 13, color: colors.contentPrimary)),
          ),
        ],
      ),
    );
  }
}
