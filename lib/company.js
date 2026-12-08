'use strict';
/* =====================================================================
   One place for the company's legal and tax details. Invoices, the
   legal pages, the footer and the BIR Certificate of Registration
   panel all read from here, so they can never disagree.

   Every value can be set in Railway → Variables without a code change.
   ===================================================================== */

const POWERED_BY = 'SolidMax Construction Development Service';

function company() {
  const env = process.env;
  // Until BIR registration is complete (BIR_REGISTERED=true in Railway), the
  // app never shows a TIN, VAT status or BIR permit, and documents are
  // "Order Summary / Acknowledgment Receipt" — not BIR sales invoices.
  const birRegistered = env.BIR_REGISTERED === 'true';
  return {
    birRegistered,
    // Registration — KARGADA is a brand of a DTI-registered sole proprietorship.
    registeredName: env.SELLER_REGISTERED_NAME || 'KARGADA LOGISTICS SERVICES',
    entityType: env.SELLER_ENTITY_TYPE || 'DTI-registered sole proprietorship',
    // Proprietor's name is kept off the website; it appears only on official BIR invoices (required there).
    ownerName: birRegistered ? (env.SELLER_OWNER_NAME || 'MARK LOIS JULIAN RAZON') : '',
    dtiNo: env.DTI_BN_NO || '8657604',               // DTI business name certificate no.
    dtiValid: env.DTI_BN_VALID || 'December 08, 2026 to December 08, 2031',
    dtiScope: env.DTI_BN_SCOPE || 'Barangay (San Simon, Pampanga)',
    businessName: env.SELLER_BUSINESS_NAME || 'KARGADA',
    tin: birRegistered ? (env.SELLER_TIN || '') : '',
    vatRegistered: birRegistered && env.SELLER_VAT_REGISTERED === 'true',
    // The street address is kept off the website; only the town shows until BIR
    // registration (official invoices must carry the full registered address).
    fullAddress: env.SELLER_ADDRESS || '12 Obedience St., Brgy. San Pablo Proper, San Simon, Pampanga 2015, Philippines',
    address: birRegistered ? (env.SELLER_ADDRESS || '12 Obedience St., Brgy. San Pablo Proper, San Simon, Pampanga 2015, Philippines')
      : (env.SELLER_PUBLIC_ADDRESS || 'San Simon, Pampanga, Philippines'),
    secRegNo: env.SEC_REG_NO || '',

    // Contact (the mailboxes must exist — see the privacy notice)
    email: env.SELLER_EMAIL || 'support@kargadaph.com',
    phone: env.SELLER_PHONE || '',
    website: env.PUBLIC_URL || 'https://kargadaph.com',

    // Data Privacy Act (RA 10173): Data Protection Officer
    dpoName: env.DPO_NAME || 'Data Protection Officer',
    dpoEmail: env.DPO_EMAIL || 'dpo@kargadaph.com',
    npcRegNo: env.NPC_REG_NO || '',

    // BIR Certificate of Registration (Form 2303) — shown in the COR panel
    cor: {
      ocn: env.BIR_COR_OCN || '',               // Online Certificate Number / COR control no.
      rdo: env.BIR_RDO || '',                   // Revenue District Office code + name
      registeredOn: env.BIR_COR_DATE || '',
      taxTypes: env.BIR_TAX_TYPES || '',        // e.g. "Income Tax; Value-Added Tax; Withholding Tax"
      lineOfBusiness: env.BIR_LINE_OF_BUSINESS || 'Freight transport by road / logistics booking services',
      imageUrl: env.BIR_COR_IMAGE_URL || ''     // optional scanned copy, e.g. /legal/bir-cor.jpg
    },

    // Electronic invoicing / CAS (BIR RR 7-2024; RR 11-2025 EIS)
    // BIR Acknowledgment Certificate for the system-generated invoices (Railway variables override these).
    casPermitNo: birRegistered ? (env.SELLER_CAS_PERMIT_NO || env.SELLER_CAS_ACK_NO || '') : '',
    casPermitDate: birRegistered ? (env.SELLER_CAS_PERMIT_DATE || env.SELLER_CAS_ACK_DATE || '') : '',
    invoiceSeries: birRegistered ? (env.SELLER_INVOICE_SERIES || '') : '',  // approved serial range

    // Name printed under the signature on every sales invoice.
    authorizedRep: env.INVOICE_AUTHORIZED_REP || 'Patricia C. Dispo',
    poweredBy: env.SELLER_POWERED_BY || POWERED_BY
  };
}

// Versions of the legal texts a customer agrees to (stored with each consent).
const LEGAL_VERSIONS = {
  privacy: '2026-12-05',
  terms: '2026-12-05',
  carriage: '2026-12-05'
};

module.exports = { company, LEGAL_VERSIONS, POWERED_BY };
