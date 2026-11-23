import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/experience_api.dart';
import '../data/local_store.dart';
import '../domain/account_models.dart';

/// Account-section state. Backed by [LocalStore] (SharedPreferences) as the
/// client-side stand-in for the not-yet-wired account APIs documented on each
/// model. Dev fixtures are seeded **once** and thereafter persist.

LocalStore _store(Ref ref) => ref.read(localStoreProvider);

String _newId(String prefix) =>
    '${prefix}_${DateTime.now().microsecondsSinceEpoch}';

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

class ProfileNotifier extends Notifier<AccountProfile> {
  @override
  AccountProfile build() {
    final stored = _store(ref).readProfile();
    final api = ref.read(experienceApiProvider);
    final email = api.sessionEmail?.trim() ?? '';
    if (email.isNotEmpty) {
      final sameProfile = stored != null &&
          stored.email.trim().toLowerCase() == email.toLowerCase();
      final name = sameProfile && stored.name.trim().isNotEmpty
          ? stored.name.trim()
          : (api.sessionName?.trim().isNotEmpty == true
              ? api.sessionName!.trim()
              : _nameFromEmail(email));
      return AccountProfile(
        name: name,
        email: email,
        phone: sameProfile ? stored.phone : '',
      );
    }
    return stored ??
        const AccountProfile(
          name: 'Rahul Sharma',
          email: 'rahul.sharma@example.com',
          phone: '+91 98765 43210',
        );
  }

  Future<void> save(AccountProfile profile) async {
    state = profile;
    await _store(ref).writeProfile(profile);
  }
}

String _nameFromEmail(String email) {
  final local = email.split('@').first.trim();
  if (local.isEmpty) return email;
  return local
      .split(RegExp(r'[._-]+'))
      .where((part) => part.isNotEmpty)
      .map((part) => '${part[0].toUpperCase()}${part.substring(1)}')
      .join(' ');
}

final profileProvider =
    NotifierProvider<ProfileNotifier, AccountProfile>(ProfileNotifier.new);

// ---------------------------------------------------------------------------
// Saved addresses
// ---------------------------------------------------------------------------

class AddressesNotifier extends Notifier<List<SavedAddress>> {
  @override
  List<SavedAddress> build() {
    final store = ref.read(localStoreProvider);
    if (!store.hasAddresses()) {
      final seed = _addressSeed();
      store.writeAddresses(seed); // fire-and-forget first-run seed
      return seed;
    }
    final persisted = store.readAddresses();
    final migrated = _migrateSeedAddresses(persisted);
    if (migrated.$2) store.writeAddresses(migrated.$1);
    return migrated.$1;
  }

  Future<void> _persist(List<SavedAddress> next) async {
    state = next;
    await _store(ref).writeAddresses(next);
  }

  Future<void> add(SavedAddress address) async {
    var next = <SavedAddress>[...state, address];
    if (address.isDefault || next.length == 1) {
      next = _withDefault(next, address.id);
    }
    await _persist(next);
  }

  Future<void> update(SavedAddress address) async {
    var next = <SavedAddress>[
      for (final a in state) a.id == address.id ? address : a,
    ];
    if (address.isDefault) next = _withDefault(next, address.id);
    if (next.isNotEmpty && next.every((a) => !a.isDefault)) {
      next = _withDefault(next, next.first.id);
    }
    await _persist(next);
  }

  Future<void> remove(String id) async {
    final wasDefault = state.any((a) => a.id == id && a.isDefault);
    var next = state.where((a) => a.id != id).toList();
    if (wasDefault && next.isNotEmpty) next = _withDefault(next, next.first.id);
    await _persist(next);
  }

  Future<void> setDefault(String id) async => _persist(_withDefault(state, id));

  List<SavedAddress> _withDefault(List<SavedAddress> list, String id) =>
      <SavedAddress>[
        for (final a in list) a.copyWith(isDefault: a.id == id),
      ];
}

final addressesProvider =
    NotifierProvider<AddressesNotifier, List<SavedAddress>>(
        AddressesNotifier.new);

final defaultAddressProvider = Provider<SavedAddress?>((ref) {
  final list = ref.watch(addressesProvider);
  for (final a in list) {
    if (a.isDefault) return a;
  }
  return list.isEmpty ? null : list.first;
});

/// Last address used at checkout, persisted across restarts.
class LastCheckoutAddressNotifier extends Notifier<String?> {
  @override
  String? build() => ref.read(localStoreProvider).readLastCheckoutAddressId();

  Future<void> set(String id) async {
    state = id;
    await ref.read(localStoreProvider).writeLastCheckoutAddressId(id);
  }
}

final lastCheckoutAddressProvider =
    NotifierProvider<LastCheckoutAddressNotifier, String?>(
        LastCheckoutAddressNotifier.new);

/// Address to open checkout with: the last used one when it still exists,
/// otherwise the default, otherwise the first saved address.
final checkoutStartAddressProvider = Provider<SavedAddress?>((ref) {
  final addresses = ref.watch(addressesProvider);
  final lastId = ref.watch(lastCheckoutAddressProvider);
  for (final address in addresses) {
    if (address.id == lastId) return address;
  }
  return ref.watch(defaultAddressProvider);
});

// ---------------------------------------------------------------------------
// Wishlist
// ---------------------------------------------------------------------------

class WishlistNotifier extends Notifier<List<String>> {
  @override
  List<String> build() {
    try {
      final store = ref.read(localStoreProvider);
      if (!store.hasWishlist()) {
        const seed = <String>['prod_drill', 'prod_grinder', 'prod_tiles'];
        store.writeWishlist(seed);
        return seed;
      }
      return store.readWishlist();
    } catch (_) {
      return const <String>[];
    }
  }

  bool contains(String id) => state.contains(id);

  Future<void> add(String id) async {
    if (state.contains(id)) return;
    final next = <String>[id, ...state];
    state = next;
    try {
      await _store(ref).writeWishlist(next);
    } catch (_) {/* in-memory only */}
  }

  Future<void> remove(String id) async {
    final next = state.where((s) => s != id).toList();
    state = next;
    try {
      await _store(ref).writeWishlist(next);
    } catch (_) {/* in-memory only */}
  }

  Future<void> toggle(String id) => state.contains(id) ? remove(id) : add(id);
}

final wishlistProvider =
    NotifierProvider<WishlistNotifier, List<String>>(WishlistNotifier.new);

// ---------------------------------------------------------------------------
// Payment methods
// ---------------------------------------------------------------------------

class PaymentMethodsNotifier extends Notifier<List<PaymentMethod>> {
  /// Card that older builds seeded into a fresh profile. It was never a real
  /// saved card, so it is dropped on read and never seeded again.
  static const _legacySeedCardId = 'pm_saved_hdfc';

  @override
  List<PaymentMethod> build() {
    final store = ref.read(localStoreProvider);
    final supported = _supportedMethods();
    if (!store.hasPaymentMethods()) {
      store.writePaymentMethods(supported);
      return supported;
    }
    final stored = store.readPaymentMethods();
    // Guard against a stale/partial store: keep supported methods always.
    final saved = stored
        .where((m) => m.removable && m.id != _legacySeedCardId)
        .toList();
    if (saved.length != stored.where((m) => m.removable).length) {
      // Persist the cleanup so the demo card cannot reappear from storage.
      store.writePaymentMethods(<PaymentMethod>[...supported, ...saved]);
    }
    return <PaymentMethod>[...supported, ...saved];
  }

  Future<void> _persistSaved(List<PaymentMethod> all) async {
    state = all;
    await _store(ref).writePaymentMethods(all);
  }

  Future<void> addSaved(PaymentMethod method) async {
    var next = <PaymentMethod>[...state, method];
    if (method.isDefault) {
      next = <PaymentMethod>[
        for (final m in next)
          m.copyWith(isDefault: m.removable ? m.id == method.id : false),
      ];
    }
    await _persistSaved(next);
  }

  Future<void> setDefault(String id) async {
    await _persistSaved(<PaymentMethod>[
      for (final m in state)
        m.copyWith(isDefault: m.removable ? m.id == id : false),
    ]);
  }

  Future<void> remove(String id) async {
    final next = state.where((m) => m.id != id || !m.removable).toList();
    await _persistSaved(next);
  }
}

final paymentMethodsProvider =
    NotifierProvider<PaymentMethodsNotifier, List<PaymentMethod>>(
        PaymentMethodsNotifier.new);

// ---------------------------------------------------------------------------
// GST details + invoices
// ---------------------------------------------------------------------------

class GstNotifier extends Notifier<GstDetails> {
  @override
  GstDetails build() => _store(ref).readGst() ?? const GstDetails();

  Future<void> save(GstDetails gst) async {
    state = gst;
    await _store(ref).writeGst(gst);
  }
}

final gstProvider = NotifierProvider<GstNotifier, GstDetails>(GstNotifier.new);

/// Invoices for the account.
///
/// Integration contract: `GET /store/customers/me/invoices`. Dev fixtures until
/// the endpoint exists; the buyer's GSTIN is stamped onto new invoices.
final invoicesProvider = Provider<List<Invoice>>((ref) {
  final gst = ref.watch(gstProvider);
  return <Invoice>[
    Invoice(
      id: 'inv_10428',
      number: 'INV-2026-10428',
      orderRef: 'Order #BK-10428',
      dateLabel: '24 Sep 2026',
      amountMinor: 649900,
      gstin: gst.gstin,
    ),
    Invoice(
      id: 'inv_10427',
      number: 'INV-2026-10427',
      orderRef: 'Order #BK-10427',
      dateLabel: '18 Sep 2026',
      amountMinor: 329900,
      status: InvoiceStatus.pending,
      gstin: gst.gstin,
    ),
    Invoice(
      id: 'inv_10419',
      number: 'INV-2026-10419',
      orderRef: 'Order #BK-10419',
      dateLabel: '02 Sep 2026',
      amountMinor: 115000,
      gstin: gst.gstin,
    ),
  ];
});

// ---------------------------------------------------------------------------
// Help & Support tickets
// ---------------------------------------------------------------------------

class TicketsNotifier extends Notifier<List<SupportTicket>> {
  @override
  List<SupportTicket> build() {
    final store = ref.read(localStoreProvider);
    if (!store.hasTickets()) return const <SupportTicket>[];
    return store.readTickets();
  }

  Future<void> add({
    required String subject,
    required String category,
    required String message,
  }) async {
    final next = <SupportTicket>[
      SupportTicket(
        id: _newId('tkt'),
        subject: subject,
        category: category,
        message: message,
        createdLabel: _todayLabel(),
      ),
      ...state,
    ];
    state = next;
    await _store(ref).writeTickets(next);
  }
}

final ticketsProvider =
    NotifierProvider<TicketsNotifier, List<SupportTicket>>(TicketsNotifier.new);

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

class SettingsNotifier extends Notifier<AppSettings> {
  @override
  AppSettings build() => _store(ref).readSettings();

  Future<void> update(AppSettings settings) async {
    state = settings;
    await _store(ref).writeSettings(settings);
  }
}

final settingsProvider =
    NotifierProvider<SettingsNotifier, AppSettings>(SettingsNotifier.new);

// ---------------------------------------------------------------------------
// Dev fixtures
// ---------------------------------------------------------------------------

List<SavedAddress> _addressSeed() => <SavedAddress>[
      const SavedAddress(
        id: 'addr_home',
        label: 'Home',
        fullName: 'Rahul Sharma',
        phone: '+91 98765 43210',
        line1: 'B-24, Shanti Kunj',
        line2: 'Near City Mall',
        city: 'Bhiwadi',
        state: 'Rajasthan',
        pincode: '301019',
        isDefault: true,
      ),
      const SavedAddress(
        id: 'addr_site',
        label: 'Site',
        fullName: 'Rahul Sharma (Site office)',
        phone: '+91 98765 43210',
        line1: 'Plot 14, Industrial Area',
        city: 'Bhiwadi',
        state: 'Rajasthan',
        pincode: '301019',
      ),
      _officeAddress(),
    ];

/// Third demo address so switching away from the default is visible.
SavedAddress _officeAddress() => const SavedAddress(
      id: 'addr_office',
      label: 'Office',
      fullName: 'Rahul Sharma',
      phone: '+91 98765 43210',
      line1: '3rd Floor, Sunrise Tower',
      line2: 'MG Road',
      city: 'Jaipur',
      state: 'Rajasthan',
      pincode: '302001',
    );

/// Adds the office address to the untouched two-address seed. Buyer-created or
/// edited lists are never rewritten.
(List<SavedAddress>, bool) _migrateSeedAddresses(List<SavedAddress> persisted) {
  final ids = persisted.map((address) => address.id).toSet();
  if (persisted.length == 2 &&
      ids.containsAll(<String>{'addr_home', 'addr_site'}) &&
      !ids.contains('addr_office')) {
    return (<SavedAddress>[...persisted, _officeAddress()], true);
  }
  return (persisted, false);
}

List<PaymentMethod> _supportedMethods() => const <PaymentMethod>[
      PaymentMethod(
        id: 'pm_upi',
        kind: PaymentMethodKind.upi,
        label: 'UPI',
        detail: 'GPay, PhonePe, Paytm & more',
        removable: false,
      ),
      PaymentMethod(
        id: 'pm_card',
        kind: PaymentMethodKind.card,
        label: 'Credit / Debit card',
        detail: 'Visa, Mastercard, RuPay',
        removable: false,
      ),
      PaymentMethod(
        id: 'pm_nb',
        kind: PaymentMethodKind.netbanking,
        label: 'Net banking',
        detail: 'All major banks',
        removable: false,
      ),
      PaymentMethod(
        id: 'pm_cod',
        kind: PaymentMethodKind.cod,
        label: 'Cash on delivery',
        detail: 'Pay when your order arrives',
        removable: false,
      ),
    ];

String _todayLabel() {
  const months = <String>[
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  final now = DateTime.now();
  return '${now.day.toString().padLeft(2, '0')} ${months[now.month - 1]} ${now.year}';
}
