import { sanitizeHttpsUrl } from '@/lib/safe-url';

export type PartnerKind = 'sponsor' | 'distribution' | 'backer';
export type PartnerVerification = 'verified' | 'self_claimed';

export type PartnerRecord = {
  id: string;
  name: string;
  kind: PartnerKind;
  verification: PartnerVerification;
  url?: string;
  logoUrl?: string;
  note?: string;
};

export type CrewCredit = {
  name: string;
  role: string;
  username?: string;
};

export function normalizePartners(raw: unknown): PartnerRecord[] {
  if (!Array.isArray(raw)) return [];
  const partners: PartnerRecord[] = [];
  raw.forEach((item, idx) => {
    const row = item as Partial<PartnerRecord>;
    const name = String(row?.name || '').trim();
    if (!name) return;
    const kind: PartnerKind =
      row.kind === 'distribution' || row.kind === 'backer' || row.kind === 'sponsor' ? row.kind : 'sponsor';
    partners.push({
      id: String(row.id || `partner-${idx}`),
      name: name.slice(0, 80),
      kind,
      verification: row.verification === 'verified' ? 'verified' : 'self_claimed',
      url: sanitizeHttpsUrl(row.url, 300),
      logoUrl: sanitizeHttpsUrl(row.logoUrl, 500),
      note: row.note ? String(row.note).slice(0, 200) : undefined,
    });
  });
  return partners;
}

export function publicPartnerRoster(opts: {
  partners: unknown;
  partnerRosterPublic?: boolean;
  isOwnProfile?: boolean;
}): { visible: boolean; partners: PartnerRecord[] } {
  const partners = normalizePartners(opts.partners);
  const visible = Boolean(opts.isOwnProfile || opts.partnerRosterPublic);
  return { visible, partners: visible ? partners : [] };
}

export function sanitizeOwnerPartners(raw: unknown, existing: unknown): PartnerRecord[] {
  const previous = new Map(normalizePartners(existing).map((p) => [p.id, p]));
  return normalizePartners(raw).map((partner) => {
    const prior = previous.get(partner.id);
    return {
      ...partner,
      // Owners may self-claim; verified stays verified only if it already was.
      verification: prior?.verification === 'verified' ? 'verified' : 'self_claimed',
    };
  });
}
