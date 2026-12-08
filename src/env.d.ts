// Vite turns an import with this suffix into a worker bundled inline into the page.
declare module "*?worker&inline"
{
    const InlineWorker: new () => Worker;
    export default InlineWorker;
}
