import { NavLink, Route, Routes } from "react-router-dom";
import AdminModule from "./modules/admin";
import AnnouncementsModule from "./modules/announcements";
import AuthModule from "./modules/auth";
import CartModule from "./modules/cart";
import CatalogModule from "./modules/catalog";
import OrdersModule from "./modules/orders";
import PaymentsModule from "./modules/payments";

const navigation = [
  { to: "/", label: "Accueil", end: true },
  { to: "/catalogue", label: "Catalogue" },
  { to: "/panier", label: "Panier" },
  { to: "/commandes", label: "Commandes" },
  { to: "/paiement", label: "Paiement" },
  { to: "/compte", label: "Compte" },
  { to: "/annonces", label: "Annonces" },
  { to: "/administration", label: "Administration" },
];

function HomePage() {
  return (
    <section className="welcome">
      <p className="eyebrow">WTR · Boutique en ligne</p>
      <h1>Bienvenue dans votre boutique.</h1>
      <p>
        La navigation est prête. Choisissez un espace pour découvrir les modules
        actuellement en cours d’intégration.
      </p>
      <NavLink className="primary-link" to="/catalogue">
        Explorer le catalogue
      </NavLink>
    </section>
  );
}

function NotFoundPage() {
  return (
    <section className="welcome">
      <p className="eyebrow">Erreur 404</p>
      <h1>Cette page n’existe pas.</h1>
      <NavLink className="primary-link" to="/">
        Retour à l’accueil
      </NavLink>
    </section>
  );
}

export default function App() {
  return (
    <div className="app-shell">
      <header className="site-header">
        <NavLink className="brand" to="/" aria-label="WTR, accueil">
          <span className="brand-mark">W</span>
          <span>WTR</span>
        </NavLink>
        <nav aria-label="Navigation principale">
          {navigation.map(({ to, label, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => (isActive ? "nav-link active" : "nav-link")}
            >
              {label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/catalogue" element={<CatalogModule />} />
          <Route path="/panier" element={<CartModule />} />
          <Route path="/commandes" element={<OrdersModule />} />
          <Route path="/paiement" element={<PaymentsModule />} />
          <Route path="/compte" element={<AuthModule />} />
          <Route path="/annonces" element={<AnnouncementsModule />} />
          <Route path="/administration" element={<AdminModule />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
      <footer>WTR · Projet e-commerce</footer>
    </div>
  );
}
