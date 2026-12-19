import React from 'react'
import {createRoot} from 'react-dom/client'
import '../../index.css'
import DemoPage from '../DemoPage'
import demo from './productionDemo'

createRoot(document.getElementById('root')).render(<DemoPage {...demo}/>)
