import { BrowserRouter, Route, Routes } from 'react-router-dom';

function PlaceholderHome() {
  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <div className="card-surface p-6 max-w-md w-full">
        <h1 className="text-xl font-semibold text-[#252D38]">DukaanDaar</h1>
        <p className="text-sm text-[#4F5C6A] mt-1">
          Bol ke order karo. Bol ke dukaan chalao.
        </p>
      </div>
    </main>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="*" element={<PlaceholderHome />} />
      </Routes>
    </BrowserRouter>
  );
}
