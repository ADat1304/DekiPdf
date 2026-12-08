import React from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { StudyLayout } from './StudyLayout';
import { StudyHomePage } from './pages/StudyHomePage';
import { StudyLibraryPage } from './pages/StudyLibraryPage';
import { CreateDeckPage } from './pages/CreateDeckPage';
import { DeckPage } from './pages/DeckPage';

export const StudyRoutes: React.FC = () => (
  <Routes>
    <Route element={<StudyLayout />}>
      <Route index element={<StudyHomePage />} />
      <Route path="library" element={<StudyLibraryPage />} />
      <Route path="create" element={<CreateDeckPage />} />
      <Route path="all" element={<DeckPage kind="all" />} />
      <Route path="all/learn" element={<DeckPage kind="all" isLearnMode />} />
      <Route path="file/:fileId" element={<DeckPage kind="vocab_file" />} />
      <Route path="file/:fileId/learn" element={<DeckPage kind="vocab_file" isLearnMode />} />
      <Route path="doc/:docId" element={<DeckPage kind="doc" />} />
      <Route path="doc/:docId/learn" element={<DeckPage kind="doc" isLearnMode />} />
      <Route path="*" element={<Navigate to="/study" replace />} />
    </Route>
  </Routes>
);

export default StudyRoutes;
