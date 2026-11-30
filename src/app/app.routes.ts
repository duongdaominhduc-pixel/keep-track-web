import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/guards/auth.guard';
import { AuthPageComponent } from './features/auth/auth-page.component';
import { TodayPageComponent } from './features/today/today-page.component';
import { TasksPageComponent } from './features/tasks/tasks-page.component';
import { ReadingPageComponent } from './features/reading/reading-page.component';
import { ResourcesPageComponent } from './features/resources/resources-page.component';
import { AppShellComponent } from './layout/app-shell.component';

export const routes: Routes = [
  {
    path: 'auth',
    component: AuthPageComponent,
    canActivate: [guestGuard],
  },
  {
    path: '',
    component: AppShellComponent,
    canActivate: [authGuard],
    children: [
      {
        path: 'today',
        component: TodayPageComponent,
      },
      {
        path: 'tasks',
        component: TasksPageComponent,
      },
      {
        path: 'reading',
        component: ReadingPageComponent,
      },
      {
        path: 'resources',
        component: ResourcesPageComponent,
      },
      {
        path: '',
        redirectTo: 'today',
        pathMatch: 'full',
      },
    ],
  },
  {
    path: '**',
    redirectTo: 'today',
  },
];
