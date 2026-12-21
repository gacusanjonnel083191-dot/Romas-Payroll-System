export const ORDERING_APP_APK = '/customer-ordering-preview/Romas-Ordering.apk';

export function orderAppDownloadMarkup({liveOrdering,hasSavedOrder}) {
  if (!liveOrdering || !hasSavedOrder) return '';
  return `<aside class="order-app-download" aria-label="Roma’s Donuts Android app">
    <div><strong>Keep your order updates handy</strong>
    <p>Open <strong>My Orders</strong> to check your status and messages. If this order doesn’t appear in the app, return to the browser you used to order. No push alerts are sent.</p></div>
    <a class="btn btn-primary" href="${ORDERING_APP_APK}" download="Romas-Ordering.apk">Download Roma’s Donuts App (Android)</a>
  </aside>`;
}
