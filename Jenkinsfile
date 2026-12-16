pipeline {
    agent { label 'built-in' }
    options {
        timestamps()
        skipDefaultCheckout(true)
        disableConcurrentBuilds()
        buildDiscarder(logRotator(numToKeepStr: '30'))
        timeout(time: 15, unit: 'MINUTES')
    }
    triggers {
        cron(env.BRANCH_NAME == 'master' && !env.CHANGE_ID ? 'TZ=Asia/Shanghai\n45 3 * * *' : '')
    }
    stages {
        stage('Checkout') {
            steps {
                deleteDir()
                checkout scm
            }
        }
        stage('Offline checks') {
            steps {
                sh '''
                    QA="$HOME/qa-wechat/node_modules"
                    export PATH="$QA/node-linux-arm64/bin:$QA/.bin:$PATH"
                    node --version
                    PYTHON=/usr/bin/python3 bash tests/check.sh
                '''
            }
        }
    }
    post {
        cleanup { deleteDir() }
    }
}
