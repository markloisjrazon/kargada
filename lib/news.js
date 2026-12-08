'use strict';
/**
 * News & promos shown in the app's News tab (newest first). Each poster is a
 * 1080×1080 image in public/img/news/ — ready to post on Facebook/Instagram.
 * cta.action: book | interisland | vouchers | share
 */
const POSTS = [
  { id: 'live-tracking', date: '2026-12-08', tag: 'New feature', image: '/img/news/interisland-roro.jpg',
    title: 'Track your cargo live — like a courier parcel, but for trucks',
    body: [
      'Every order now has a tracking page: a timeline of each step (driver assigned, cargo picked up, in transit, on the ferry, arrived, delivered) and a live map of the truck while the driver is sharing location.',
      'Open Orders → Track, or tap “Share tracking” to send the link to your recipient so they can follow the delivery too. Updates also appear in your notification bell 🔔.'
    ], cta: { label: 'Track my orders', action: 'orders' } },
  { id: 'ride-2027', date: '2026-12-08', tag: 'Coming 2027', image: '/img/news/ride-2027.jpg',
    title: 'Coming in 2027: KARGADA Ride',
    body: [
      'Fast motorcycle delivery for parcels, documents and small items — same simple booking, live tracking and BIR invoice you already get with KARGADA trucks.',
      'Launch details will be posted here first. Turn on your notification bell and keep your vouchers ready!'
    ], cta: { label: 'Share KARGADA', action: 'share' } },
  { id: 'aircargo-2027', date: '2026-12-08', tag: 'Coming 2027', image: '/img/news/aircargo-2027.jpg',
    title: 'Coming in 2027: KARGADA AirCargo',
    body: [
      'For shipments that cannot wait: book air cargo door-to-airport-to-door between Manila, Cebu, Davao and more, with one all-in price.',
      'We will announce routes and launch dates here in the News tab.'
    ], cta: { label: 'Share KARGADA', action: 'share' } },
  { id: 'suki-rewards', date: '2026-12-08', tag: 'Rewards', image: '/img/news/suki-rewards.jpg',
    title: 'KARGADA Suki Rewards: salamat sa tiwala!',
    body: [
      'We want every customer to keep coming back, so loyalty now pays. Here is how the KARGADA rewards ladder works:',
      '1) Your first booking: 10% off with the free First Booking Voucher.\n2) Share KARGADA with friends: another 10% off.\n3) After your first completed booking: the Suki Voucher unlocks — 5% off your next trips.\n4) Seasonal vouchers for holidays, paydays and big-truck jobs, posted here first.',
      'Vouchers apply by themselves at checkout — the app always picks the one that saves you the most.'
    ], cta: { label: 'See my vouchers', action: 'vouchers' } },
  { id: 'first-booking-10', date: '2026-12-08', tag: 'Promo', image: '/img/news/first-booking-10.jpg',
    title: 'First booking? Get 10% off',
    body: [
      'New to KARGADA? Claim your free First Booking Voucher in the Vouchers tab and get 10% off your first truck booking — up to ₱1,000 off city and provincial trips, or ₱2,000 off interisland.',
      'Claim it until December 25, 2026. Once claimed you have 12 hours to book, and the discount is applied automatically.'
    ], cta: { label: 'Claim my voucher', action: 'vouchers' } },
  { id: 'share-earn-10', date: '2026-12-08', tag: 'Promo', image: '/img/news/share-earn-10.jpg',
    title: 'Share KARGADA, get 10% off',
    body: [
      'Post your personal KARGADA link on Facebook, Messenger, Viber, WhatsApp, Instagram, X or WeChat. When a friend opens it, a 10% voucher lands in your account (max ₱1,000, or ₱2,000 interisland).'
    ], cta: { label: 'Share & earn', action: 'share' } },
  { id: 'holiday-newyear', date: '2026-12-08', tag: 'Promo', image: '/img/news/holiday-newyear.jpg',
    title: 'Holiday ₱100 off — and ₱200 off for New Year',
    body: [
      'Holiday Voucher: ₱100 off bookings of ₱2,000 or more, until December 25.',
      'New Year Voucher: ₱200 off bookings of ₱3,000 or more, claimable December 26 to January 10.'
    ], cta: { label: 'Claim vouchers', action: 'vouchers' } },
  { id: 'interisland-roro', date: '2026-12-07', tag: 'New feature', image: '/img/news/interisland-roro.jpg',
    title: 'Interisland trucking is here',
    body: [
      'Book door-to-door trucking between Luzon, Visayas and Mindanao. Type any pick-up and drop-off in the Philippines and get one all-in price — RoRo ferry fees included.',
      'Big interisland job? The Interisland Voucher takes 5% off bookings from ₱20,000 (up to ₱1,500).'
    ], cta: { label: 'Get an interisland price', action: 'interisland' } },
  { id: 'why-kargada', date: '2026-12-05', tag: 'About', image: '/img/news/why-kargada.jpg',
    title: 'Why businesses book with KARGADA',
    body: [
      'See the full price before you book. Choose from 12 vehicle types — sedan to 40ft wing van. Get an official BIR VAT invoice for every completed order. Ship interisland with ferry fees included.'
    ], cta: { label: 'Book a truck', action: 'book' } }
];

module.exports = { list: () => POSTS };
