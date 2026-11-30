// 
// Dashboard shell — sidebar, header and repo filter shared by every page in
// this folder.
//
// (dashboard) is a route group: the parentheses keep it out of the URL, so
// (dashboard)/prs/page.tsx serves /prs. It exists only so these routes share
// this layout; /login sits outside it and renders without the shell.
// 

import { Sidebar } from '@/components/common/Sidebar'
import { Header } from '@/components/common/Header'
import { RepoFilterProvider } from '@/components/common/RepoFilter/context'

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <RepoFilterProvider>
      <div className="flex h-screen overflow-hidden">
        <Sidebar />
        <div className="flex flex-col flex-1 overflow-hidden">
          <Header />
          <main className="flex-1 overflow-y-auto bg-background">
            {children}
          </main>
        </div>
      </div>
    </RepoFilterProvider>
  )
}
