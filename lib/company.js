'use strict';
/* =====================================================================
   One place for the company's legal and tax details. Invoices, the
   legal pages, the footer and the BIR Certificate of Registration
   panel all read from here, so they can never disagree.

   Every value can be set in Railway → Variables without a code change.
   ===================================================================== */

const POWERED_BY = 'SolidMax Construction Management Service';

function company() {
  const env = process.env;
  return {
    // Registration (BIR / SEC)
    registeredName: env.SELLER_REGISTERED_NAME || 'Kargada Philippines, Inc.',
    businessName: env.SELLER_BUSINESS_NAME || 'KARGADA',
    tin: env.SELLER_TIN || '805-367-061-00000',
    vatRegistered: env.SELLER_VAT_REGISTERED !== 'false',
    address: env.SELLER_ADDRESS || '24 F. Carlos St., Brgy. Baesa, Quezon City 1106, Philippines',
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
    casPermitNo: env.SELLER_CAS_PERMIT_NO || env.SELLER_CAS_ACK_NO || 'AC-025A-012026-09001',
    casPermitDate: env.SELLER_CAS_PERMIT_DATE || env.SELLER_CAS_ACK_DATE || 'Jan 06, 2026',
    invoiceSeries: env.SELLER_INVOICE_SERIES || 'INV-202601-00001 to INV-202612-99999',  // approved serial range"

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
