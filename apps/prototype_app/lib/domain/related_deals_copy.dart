/// User-facing copy for the related-deals block.
///
/// Relation labels themselves come from the experience API (`locale=hi-IN`);
/// this covers the chrome around them.
class RelatedDealsCopy {
  const RelatedDealsCopy(this.hindi);

  final bool hindi;

  String get title => hindi ? 'संबंधित ऑफ़र' : 'Related deals';
  String get add => hindi ? '+ जोड़ें' : '+ Add';
  String get added => hindi ? '✓ जोड़ा गया' : '✓ Added';
  String get addError => hindi
      ? 'कार्ट में जोड़ा नहीं जा सका। फिर कोशिश करें।'
      : 'Could not add to cart. Please retry.';

  String deals(int count, String max) =>
      hindi ? '$count ऑफ़र · $max तक बचत' : '$count deals · save up to $max';

  String save(String value) => hindi ? '$value बचत' : 'Save $value';

  String discount(int percent) => hindi ? '$percent% छूट' : '$percent% off';

  String addLabel(String product) =>
      hindi ? '$product को कार्ट में जोड़ें' : 'Add $product to cart';

  String addedLabel(String product) =>
      hindi ? '$product जोड़ा गया' : '$product added';

  static const RelatedDealsCopy en = RelatedDealsCopy(false);
  static const RelatedDealsCopy hi = RelatedDealsCopy(true);
}
