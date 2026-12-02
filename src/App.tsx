import { useEffect, useState, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { useAuth } from './auth/auth-context'
import { AuthProvider } from './auth/AuthProvider'
import { AppShell } from './components/AppShell'
import { Button, FullScreenMessage, Logo, Notice, SkeletonList, Spinner } from './components/ui'
import { UpdateBanner, UpdateProvider } from './components/update'
import { configProblem } from './lib/supabase'
import { DataProvider, useData } from './data/store'
import { AddCopies } from './screens/AddCopies'
import { Catalogue } from './screens/Catalogue'
import { Collections } from './screens/Collections'
import { ExpenseForm } from './screens/ExpenseForm'
import { ExportData } from './screens/ExportData'
import { FigurePage } from './screens/FigurePage'
import { Home } from './screens/Home'
import { Hunt } from './screens/Hunt'
import { HuntForm } from './screens/HuntForm'
import { Import } from './screens/Import'
import { ListingForm } from './screens/ListingForm'
import { ListingReview } from './screens/ListingReview'
import { ListingTemplates } from './screens/ListingTemplates'
import { ListingTextForm } from './screens/ListingTextForm'
import { Listings } from './screens/Listings'
import { MarkSold } from './screens/MarkSold'
import { Money } from './screens/Money'
import { More } from './screens/More'
import { NotListed } from './screens/NotListed'
import { PackagePresets } from './screens/PackagePresets'
import { Photos } from './screens/Photos'
import { PurchaseForm } from './screens/PurchaseForm'
import { Purchases } from './screens/Purchases'
import { Quick } from './screens/Quick'
import { Receipts } from './screens/Receipts'
import { SaleForm } from './screens/SaleForm'
import { Sales } from './screens/Sales'
import { Scan } from './screens/Scan'
import { SellingSites } from './screens/SellingSites'
import { Login } from './screens/Login'
import { NotConnected } from './screens/NotConnected'
import { SetNewPassword } from './screens/SetNewPassword'
import { Settings } from './screens/Settings'
import { StoragePlaces } from './screens/StoragePlaces'
import { Variants } from './screens/Variants'

export function App() {
  return (
    <UpdateProvider>
      <div className="flex min-h-dvh flex-col">
        {configProblem ? (
          <>
            <UpdateBanner className="pt-safe" />
            <NotConnected problem={configProblem} />
          </>
        ) : (
          <AuthProvider>
            <AuthGate />
          </AuthProvider>
        )}
      </div>
    </UpdateProvider>
  )
}

/**
 * The single door into the app. Whatever address is typed, nothing behind the login is
 * drawn unless there is a signed-in session. (The database enforces the same rule on its
 * side, so this gate is for tidiness; the real lock is in Supabase.)
 */
function AuthGate() {
  const { status, recovering, unreachable, dismissUnreachable } = useAuth()

  if (status === 'signedIn' && !recovering) {
    return (
      <DataProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<AppShell />}>
              <Route index element={<Home />} />
              <Route path="catalogue" element={<Loaded><Catalogue /></Loaded>} />
              <Route path="figure/:key" element={<Loaded><FigurePage /></Loaded>} />
              <Route path="figure/:key/text" element={<Loaded><ListingTextForm /></Loaded>} />
              <Route path="figure/:key/set-text" element={<Loaded><ListingTextForm /></Loaded>} />
              <Route path="collections" element={<Navigate to="/collections/greg" replace />} />
              <Route path="collections/:who" element={<Loaded><Collections /></Loaded>} />
              <Route path="add" element={<Loaded><AddCopies /></Loaded>} />
              <Route path="listings" element={<Loaded><Listings /></Loaded>} />
              <Route path="listings/review" element={<Loaded><ListingReview /></Loaded>} />
              <Route path="listing/new" element={<Loaded><ListingForm /></Loaded>} />
              <Route path="listing/:id" element={<Loaded><ListingForm /></Loaded>} />
              <Route path="not-listed" element={<Loaded><NotListed /></Loaded>} />
              <Route path="more" element={<More />} />
              <Route path="quick" element={<Quick />} />
              <Route path="sell" element={<Loaded><MarkSold /></Loaded>} />
              <Route path="sales" element={<Loaded><Sales /></Loaded>} />
              <Route path="sale/:id" element={<Loaded><SaleForm /></Loaded>} />
              <Route path="purchases" element={<Loaded><Purchases /></Loaded>} />
              <Route path="purchase/new" element={<Loaded><PurchaseForm /></Loaded>} />
              <Route path="purchase/:id" element={<Loaded><PurchaseForm /></Loaded>} />
              <Route path="expense/new" element={<Loaded><ExpenseForm /></Loaded>} />
              <Route path="expense/:id" element={<Loaded><ExpenseForm /></Loaded>} />
              <Route path="receipts" element={<Loaded><Receipts /></Loaded>} />
              <Route path="hunt" element={<Loaded><Hunt /></Loaded>} />
              <Route path="hunt/new" element={<Loaded><HuntForm /></Loaded>} />
              <Route path="hunt/:id" element={<Loaded><HuntForm /></Loaded>} />
              <Route path="scan" element={<Loaded><Scan /></Loaded>} />
              <Route path="photos" element={<Loaded><Photos /></Loaded>} />
              <Route path="money" element={<Loaded><Money /></Loaded>} />
              <Route path="export" element={<Loaded><ExportData /></Loaded>} />
              <Route path="settings" element={<Settings />} />
              <Route path="settings/templates" element={<Loaded><ListingTemplates /></Loaded>} />
              <Route path="settings/packages" element={<Loaded><PackagePresets /></Loaded>} />
              <Route path="settings/storage" element={<Loaded><StoragePlaces /></Loaded>} />
              <Route path="settings/sites" element={<Loaded><SellingSites /></Loaded>} />
              <Route path="settings/variants" element={<Loaded><Variants /></Loaded>} />
              <Route path="import" element={<Import />} />
              <Route path="check" element={<Navigate to="/import" replace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </DataProvider>
    )
  }

  return (
    <>
      <UpdateBanner className="pt-safe" />
      {status === 'loading' ? (
        <Opening />
      ) : status === 'signedIn' ? (
        <SetNewPassword />
      ) : unreachable ? (
        <FullScreenMessage>
          <div className="mb-6 flex flex-col items-center text-center">
            <Logo size={56} />
            <h1 className="mt-4 text-display">Can’t reach the database</h1>
          </div>
          <Notice tone="warn">
            Check your internet connection. You have not been signed out; the app just could not confirm your
            sign-in.
          </Notice>
          <Button className="mt-4 w-full" onClick={() => window.location.reload()}>
            Try again
          </Button>
          <div className="mt-2 text-center">
            <Button variant="quiet" onClick={dismissUnreachable}>
              Sign in instead
            </Button>
          </div>
        </FullScreenMessage>
      ) : (
        <Login />
      )}
    </>
  )
}

/** The start-up screen. Says so if confirming the sign-in is taking a while (poor signal, for example). */
function Opening() {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 6000)
    return () => window.clearTimeout(timer)
  }, [])
  return (
    <FullScreenMessage>
      <div className="flex flex-col items-center gap-3 text-center text-ink-2" role="status">
        <Spinner />
        <p className="text-sm">{slow ? 'Still trying to reach the database. Check your connection.' : 'Opening…'}</p>
      </div>
    </FullScreenMessage>
  )
}

/** Shows a screen only once the collection has been loaded; otherwise says what is happening. */
function Loaded({ children }: { children: ReactNode }) {
  const { status, error, reload } = useData()
  if (status === 'loading') {
    // Grey placeholder rows in the shape of the list that is about to appear.
    return <SkeletonList />
  }
  if (status === 'error') {
    return (
      <div className="space-y-3">
        <Notice tone="bad">{error ?? 'Could not load your data.'}</Notice>
        <Button variant="secondary" onClick={reload}>
          Try again
        </Button>
      </div>
    )
  }
  return <>{children}</>
}
