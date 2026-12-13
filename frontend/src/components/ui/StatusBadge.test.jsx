import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import StatusBadge from './StatusBadge'

describe('StatusBadge', () => {
  it('renders the monitor status label', () => {
    render(<StatusBadge status="DOWN" />)

    expect(screen.getByText('Down')).toBeInTheDocument()
  })
})
