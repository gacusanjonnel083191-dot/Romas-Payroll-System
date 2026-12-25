export const ORDERING_APP_APK = '/customer-ordering-preview/Romas-Ordering.apk';

const canShowAppDownload = ({liveOrdering,hasSavedOrder}) => liveOrdering && hasSavedOrder;
const downloadButton = () => `<a class="btn btn-primary" href="${ORDERING_APP_APK}" download="Romas-Ordering.apk">For order updates, download Roma’s Donuts</a>`;

export function orderAppDownloadMarkup({liveOrdering,hasSavedOrder}) {
  if (!canShowAppDownload({liveOrdering,hasSavedOrder})) return '';
  return `<aside class="order-app-download" aria-label="Roma’s Donuts Android app">
    <div><strong>Keep your order updates handy</strong>
    <p>Open <strong>My Orders</strong> to check your status and messages. If this order doesn’t appear in the app, return to the browser you used to order. No push alerts are sent.</p></div>
    ${downloadButton()}
  </aside>`;
}

export function orderAppFooterMarkup(options) {
  return canShowAppDownload(options)
    ? `<aside class="order-app-download order-app-download-bottom" aria-label="Download the Android app">${downloadButton()}</aside>`
    : '';
}
