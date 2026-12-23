// Vite turns an import with this suffix into a worker bundled as its own file.
declare module "*?worker"
{
    const BundledWorker: new (options?: { name?: string }) => Worker;
    export default BundledWorker;
}
